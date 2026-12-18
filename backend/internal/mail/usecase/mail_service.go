package usecase

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"html/template"
	"io"
	"mime/multipart"
	"net"
	"net/smtp"
	"net/textproto"
	"strings"
	"time"

	"github.com/utmstack/utmstack/backend/internal/mail/connectors"
	"github.com/utmstack/utmstack/backend/internal/mail/domain"
)

var DialTLS func(network, addr string) (net.Conn, error) = func(network, addr string) (net.Conn, error) {
	deadline := time.Now().Add(15 * time.Second)
	conn, err := (&net.Dialer{Timeout: 15 * time.Second}).Dial("tcp", addr)
	if err != nil {
		return nil, err
	}
	if err := conn.SetDeadline(deadline); err != nil {
		conn.Close()
		return nil, err
	}
	tlsConn := tls.Client(conn, &tls.Config{
		MinVersion: tls.VersionTLS12,
		ServerName: hostOnly(addr),
	})
	if err := tlsConn.Handshake(); err != nil {
		conn.Close()
		return nil, err
	}
	return tlsConn, nil
}

func hostOnly(addr string) string {
	if h, _, err := net.SplitHostPort(addr); err == nil {
		return h
	}
	return addr
}

type mailService struct {
	repo connectors.MailConfigurationRepository
}

func New(repo connectors.MailConfigurationRepository) connectors.MailService {
	return &mailService{repo: repo}
}

func (s *mailService) SendMail(ctx context.Context, to []string, cc []string, subject, body string, attatchments []domain.Attatchment) error {
	cfg, err := s.repo.GetMailConfiguration(ctx)
	if err != nil {
		return fmt.Errorf("load mail config: %w", err)
	}
	return s.SendMailWithConfig(ctx, cfg, to, cc, subject, body, attatchments)
}

func (s *mailService) SendMailWithConfig(ctx context.Context, cfg *domain.EmailConfig, to []string, cc []string, subject, body string, attatchments []domain.Attatchment) error {
	if cfg == nil {
		return fmt.Errorf("mail configuration is nil")
	}
	if cfg.Host == "" || cfg.Port == "" {
		return fmt.Errorf("mail configuration is incomplete")
	}
	to = trimAddresses(to)
	cc = trimAddresses(cc)
	if len(to) == 0 {
		return fmt.Errorf("no recipients")
	}

	msg, err := buildMessage(cfg, to, cc, subject, body, attatchments)
	if err != nil {
		return err
	}

	addr := cfg.Host + ":" + cfg.Port
	auth := smtpAuth(cfg)
	from := senderAddress(cfg)
	// net/smtp needs every recipient in the RCPT TO list — headers alone don't
	// deliver mail. Merge to+cc for the envelope; the Cc header stays for display.
	rcpt := append(append([]string(nil), to...), cc...)
	switch strings.ToLower(strings.TrimSpace(cfg.SmtpAuth)) {
	case "ssl":
		return sendViaImplicitTLS(cfg, auth, from, rcpt, msg)
	case "none", "false":
		return sendPlainNoUpgrade(addr, auth, from, rcpt, msg)
	default:
		return smtp.SendMail(addr, auth, from, rcpt, msg)
	}
}

func sendPlainNoUpgrade(addr string, auth smtp.Auth, from string, rcpt []string, msg []byte) error {
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		return fmt.Errorf("smtp plain dial %s: %w", addr, err)
	}
	defer conn.Close()
	client, err := smtp.NewClient(conn, hostOnly(addr))
	if err != nil {
		return fmt.Errorf("smtp plain: new client: %w", err)
	}
	if auth != nil {
		if err := client.Auth(auth); err != nil {
			return fmt.Errorf("smtp plain: auth: %w", err)
		}
	}
	if err := client.Mail(from); err != nil {
		return fmt.Errorf("smtp plain: mail from: %w", err)
	}
	for _, r := range rcpt {
		if err := client.Rcpt(r); err != nil {
			return fmt.Errorf("smtp plain: rcpt %s: %w", r, err)
		}
	}
	wc, err := client.Data()
	if err != nil {
		return fmt.Errorf("smtp plain: data: %w", err)
	}
	if _, err := io.WriteString(wc, string(msg)); err != nil {
		return fmt.Errorf("smtp plain: write message: %w", err)
	}
	if err := wc.Close(); err != nil {
		return fmt.Errorf("smtp plain: finish message: %w", err)
	}
	_ = client.Quit()
	return nil
}

func sendViaImplicitTLS(cfg *domain.EmailConfig, auth smtp.Auth, from string, rcpt []string, msg []byte) error {
	addr := cfg.Host + ":" + cfg.Port
	tlsConn, err := DialTLS("tcp", addr)
	if err != nil {
		if strings.Contains(err.Error(), "certificate") || strings.Contains(err.Error(), "handshake") || strings.Contains(err.Error(), "x509") {
			return fmt.Errorf("smtp ssl handshake: %w (check host/cert or try TLS on 587)", err)
		}
		return fmt.Errorf("smtp ssl: dial %s: %w", addr, err)
	}
	defer tlsConn.Close()
	client, err := smtp.NewClient(tlsConn, cfg.Host)
	if err != nil {
		return fmt.Errorf("smtp ssl: new client: %w", err)
	}
	if auth != nil {
		if err := client.Auth(auth); err != nil {
			return fmt.Errorf("smtp ssl: auth: %w", err)
		}
	}
	if err := client.Mail(from); err != nil {
		return fmt.Errorf("smtp ssl: mail from: %w", err)
	}
	for _, r := range rcpt {
		if err := client.Rcpt(r); err != nil {
			return fmt.Errorf("smtp ssl: rcpt %s: %w", r, err)
		}
	}
	wc, err := client.Data()
	if err != nil {
		return fmt.Errorf("smtp ssl: data: %w", err)
	}
	if _, err := io.WriteString(wc, string(msg)); err != nil {
		return fmt.Errorf("smtp ssl: write message: %w", err)
	}
	if err := wc.Close(); err != nil {
		return fmt.Errorf("smtp ssl: finish message: %w", err)
	}
	_ = client.Quit()
	return nil
}

func (s *mailService) SendTemplateMail(ctx context.Context, to []string, subject, tmpl string, vars map[string]string, locale string) error {
	tpl, err := template.New("mail").Parse(tmpl)
	if err != nil {
		return fmt.Errorf("parse template: %w", err)
	}
	var buf bytes.Buffer
	data := map[string]any{"Vars": vars, "Locale": locale}
	for k, v := range vars {
		data[k] = v
	}
	if err := tpl.Execute(&buf, data); err != nil {
		return fmt.Errorf("render template: %w", err)
	}
	return s.SendMail(ctx, to, nil, subject, buf.String(), nil)
}

// smtpAuth decides whether to authenticate. SmtpAuth is not always the
// literal string "true": the settings page stores the chosen encryption
// ("TLS"/"SSL"/"NONE") under this same field, so any value other than
// empty/"none"/"false" means "auth on" — this must match toEmailConfig's
// interpretation (backend/modules/appconfig/usecase/config.go) or the
// config-test button and the real send path disagree on whether to log in.
func smtpAuth(cfg *domain.EmailConfig) smtp.Auth {
	v := strings.ToLower(strings.TrimSpace(cfg.SmtpAuth))
	if v == "" || v == "none" || v == "false" || cfg.Username == "" {
		return nil
	}
	return smtp.PlainAuth("", cfg.Username, cfg.Password, cfg.Host)
}

func senderAddress(cfg *domain.EmailConfig) string {
	if cfg.From != "" {
		return cfg.From
	}
	return cfg.Username
}

// trimAddresses drops empty strings from a recipient list without touching order.
func trimAddresses(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	out := make([]string, 0, len(in))
	for _, a := range in {
		a = strings.TrimSpace(a)
		if a != "" {
			out = append(out, a)
		}
	}
	return out
}

// writeBase64Wrapped base64-encodes src and wraps it at 76 columns (RFC 2045)
// with CRLF.
func writeBase64Wrapped(w io.Writer, src []byte) error {
	enc := base64.StdEncoding.EncodeToString(src)
	for len(enc) > 76 {
		if _, err := io.WriteString(w, enc[:76]+"\r\n"); err != nil {
			return err
		}
		enc = enc[76:]
	}
	_, err := io.WriteString(w, enc)
	return err
}

func buildMessage(cfg *domain.EmailConfig, to []string, cc []string, subject, body string, attatchments []domain.Attatchment) ([]byte, error) {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)

	headers := textproto.MIMEHeader{}
	headers.Set("From", senderAddress(cfg))
	headers.Set("To", strings.Join(to, ", "))
	if len(cc) > 0 {
		headers.Set("Cc", strings.Join(cc, ", "))
	}
	if subject != "" {
		headers.Set("Subject", subject)
	}
	headers.Set("MIME-Version", "1.0")
	headers.Set("Content-Type", "multipart/mixed; boundary="+writer.Boundary())
	if cfg.Orgname != "" {
		headers.Set("X-Organization", cfg.Orgname)
	}

	var head bytes.Buffer
	for k, vs := range headers {
		for _, v := range vs {
			fmt.Fprintf(&head, "%s: %s\r\n", k, v)
		}
	}
	head.WriteString("\r\n")

	bodyHeader := textproto.MIMEHeader{}
	bodyHeader.Set("Content-Type", "text/html; charset=UTF-8")
	// base64, not quoted-printable: QP escapes every literal "=" as "=3D" and
	// forces a soft line break every 76 characters, which lands inside the
	// activation/reset links (their query string always has a literal "=", and
	// the token padding can add more) — a client or tool that doesn't fully
	// reassemble those soft breaks is left with a broken, "="-less URL (ACC-F29).
	// Short bodies with no links (e.g. the config-test mail) never hit the
	// 76-column wrap, which is why only the link-carrying mails showed it.
	bodyHeader.Set("Content-Transfer-Encoding", "base64")
	part, err := writer.CreatePart(bodyHeader)
	if err != nil {
		return nil, fmt.Errorf("create body part: %w", err)
	}
	if err := writeBase64Wrapped(part, []byte(body)); err != nil {
		return nil, fmt.Errorf("write body: %w", err)
	}

	for _, a := range attatchments {
		attHeader := textproto.MIMEHeader{}
		ct := a.ContentType
		if ct == "" {
			ct = "application/octet-stream"
		}
		attHeader.Set("Content-Type", ct)
		attHeader.Set("Content-Transfer-Encoding", "base64")
		attHeader.Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", a.Filename))
		ap, err := writer.CreatePart(attHeader)
		if err != nil {
			return nil, fmt.Errorf("create attachment part: %w", err)
		}
		encoded := make([]byte, base64.StdEncoding.EncodedLen(len(a.Bytes)))
		base64.StdEncoding.Encode(encoded, a.Bytes)
		if _, err := ap.Write(encoded); err != nil {
			return nil, fmt.Errorf("write attachment: %w", err)
		}
	}

	if err := writer.Close(); err != nil {
		return nil, fmt.Errorf("close multipart: %w", err)
	}

	return append(head.Bytes(), buf.Bytes()...), nil
}
