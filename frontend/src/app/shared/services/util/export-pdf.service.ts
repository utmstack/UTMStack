import { HttpClient, HttpResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { SERVER_API_URL } from '../../../app.constants';

@Injectable({
  providedIn: 'root'
})
export class ExportPdfService {

  public resourceUrl = SERVER_API_URL + 'api';

  constructor(private http: HttpClient) { }

  getPdf(url: string, filename: string, accessType: string): Observable<HttpResponse<Blob>> {
    const params = `?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}&accessType=${accessType}`;
    const urlWithParams = `${this.resourceUrl}/generate-pdf-report${params}`;

    return this.http.get(`${urlWithParams}`, {
      observe: 'response',
      responseType: 'blob'
    });
  }

  handlePdfResponse(response: HttpResponse<Blob> | Blob | any, filename?: string): void {
    const body = response instanceof Blob ? response : response?.body;
    if (!body || (body instanceof Blob && body.size === 0)) {
      return;
    }

    const blob = body instanceof Blob && body.type === 'application/pdf'
      ? body
      : new Blob([body], { type: 'application/pdf' });
    const resolvedFilename = this.resolveFilename(response, filename);
    this.downloadBlob(blob, resolvedFilename);
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => {
      window.URL.revokeObjectURL(url);
    }, 60000);
  }

  private resolveFilename(response: any, fallbackFilename?: string): string {
    const headerValue: string | null = response?.headers?.get?.('content-disposition')
      ?? response?.headers?.get?.('Content-Disposition')
      ?? null;
    let rawName = fallbackFilename?.trim() || '';

    if (!rawName && headerValue) {
      const utf8Match = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(headerValue);
      if (utf8Match && utf8Match[1]) {
        try {
          rawName = decodeURIComponent(utf8Match[1].trim());
        } catch {
          rawName = utf8Match[1].trim();
        }
      } else {
        const quotedMatch = /filename\s*=\s*"([^"\r\n]+)"/i.exec(headerValue);
        const plainMatch = /filename\s*=\s*([^;\r\n]+)/i.exec(headerValue);
        rawName = (quotedMatch?.[1] ?? plainMatch?.[1] ?? '').trim();
      }
    }

    const sanitized = rawName
      .replace(/[\\/:*?"<>|\r\n]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const baseName = sanitized || 'report';
    return /\.pdf$/i.test(baseName) ? baseName : `${baseName}.pdf`;
  }
}
