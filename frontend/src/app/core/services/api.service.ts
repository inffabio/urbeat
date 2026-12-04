import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { resolveApiBaseUrl } from '../utils/api-base-url';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  // Browser: empty, so every call stays relative to the storefront domain. Native app: absolute,
  // because the WebView has no proxy for `/api`.
  private readonly baseUrl = resolveApiBaseUrl();

  get<T>(path: string, params?: HttpParams, context?: HttpContext): Observable<T> {
    return this.http.get<T>(`${this.baseUrl}${path}`, { params, context });
  }

  post<T>(path: string, body: unknown, context?: HttpContext): Observable<T> {
    return this.http.post<T>(`${this.baseUrl}${path}`, body, { context });
  }

  put<T>(path: string, body: unknown): Observable<T> {
    return this.http.put<T>(`${this.baseUrl}${path}`, body);
  }

  patch<T>(path: string, body: unknown, context?: HttpContext): Observable<T> {
    return this.http.patch<T>(`${this.baseUrl}${path}`, body, { context });
  }

  delete<T>(path: string): Observable<T> {
    return this.http.delete<T>(`${this.baseUrl}${path}`);
  }
}
