package agent

import (
	"context"
	"crypto/subtle"
	"fmt"
	"strconv"
	"strings"

	"github.com/utmstack/UTMStack/agent-manager/config"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func UnaryInterceptor(ctx context.Context, req interface{}, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (interface{}, error) {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return nil, status.Error(codes.Unauthenticated, "metadata is not provided")
	}

	tenantID, err := authHeaders(md, info.FullMethod)
	if err != nil {
		return nil, err
	}

	if tenantID != "" {
		ctx = withTenant(ctx, tenantID)
	}
	return handler(ctx, req)
}

type tenantServerStream struct {
	grpc.ServerStream
	ctx context.Context
}

func (s *tenantServerStream) Context() context.Context { return s.ctx }

func StreamInterceptor(srv interface{}, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
	md, ok := metadata.FromIncomingContext(ss.Context())
	if !ok {
		return status.Error(codes.Unauthenticated, "metadata is not provided")
	}

	tenantID, err := authHeaders(md, info.FullMethod)
	if err != nil {
		return err
	}

	if tenantID != "" {
		ss = &tenantServerStream{ServerStream: ss, ctx: withTenant(ss.Context(), tenantID)}
	}
	return handler(srv, ss)
}

// authHeaders returns the tenantID resolved from the auth material when the
// connection-key path matched; otherwise "". A non-nil error means the call
// is unauthenticated and must be rejected.
func authHeaders(md metadata.MD, fullMethod string) (string, error) {
	var authType string
	var routes []string
	authKey := md.Get("key")
	authId := md.Get("id")
	connectorType := md.Get("type")
	authConnectionKey := md.Get("connection-key")
	authInternalKey := md.Get("internal-key")

	if len(authKey) > 0 && len(authId) > 0 && len(connectorType) > 0 {
		authType = "key"
		routes = config.KeyAuthRoutes()
	} else if len(authConnectionKey) > 0 {
		authType = "connection-key"
		routes = config.ConnectionKeyRoutes()
	} else if len(authInternalKey) > 0 {
		authType = "internal-key"
		routes = config.InternalKeyRoutes()
	} else {
		return "", status.Error(codes.Unauthenticated, "auth is not provided")
	}

	if !isInRoute(fullMethod, routes) {
		return "", status.Error(codes.PermissionDenied, fmt.Sprintf("route is not registered for authentication with %s auth type", authType))
	}

	switch authType {
	case "key":
		key := authKey[0]
		id, err := strconv.ParseUint(authId[0], 10, 32)
		if err != nil {
			return "", status.Error(codes.PermissionDenied, "id is not valid")
		}
		typ := strings.ToLower(connectorType[0])
		switch typ {
		case "agent":
			tenantID, valid := AgentServ.TenantForAgentKey(key, uint(id))
			if !valid {
				return "", status.Error(codes.PermissionDenied, "invalid key")
			}
			// An installed agent may enrol the forwarder that replaces its
			// legacy syslog listeners, always inside its own tenant.
			if fullMethod == registerCollectorRoute {
				return tenantID, nil
			}
		case "collector":
			if !CollectorServ.ValidateCollectorKey(key, uint(id)) {
				return "", status.Error(codes.PermissionDenied, "invalid key")
			}
		default:
			return "", status.Error(codes.PermissionDenied, "invalid type")
		}
	case "connection-key":
		tenantID, ok := AgentServ.TenantForConnectionKey(authConnectionKey[0])
		if !ok {
			return "", status.Error(codes.PermissionDenied, "invalid connection key")
		}
		return tenantID, nil
	case "internal-key":
		if !isInternalKeyValid(authInternalKey[0]) {
			return "", status.Error(codes.PermissionDenied, "internal key does not match")
		}
	}
	return "", nil
}

const registerCollectorRoute = "/agent.CollectorService/RegisterCollector"

func isInternalKeyValid(token string) bool {
	return subtle.ConstantTimeCompare([]byte(token), []byte(config.InternalKey)) == 1
}

func isInRoute(route string, list []string) bool {
	for _, r := range list {
		if r == route {
			return true
		}
	}
	return false
}
