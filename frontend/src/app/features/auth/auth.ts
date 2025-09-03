import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface MeResponse {
  displayName?: string;
  email?: string;
}

export interface LoginResponse {
  user?: { displayName?: string; email?: string };
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  constructor(private http: HttpClient) {}

  login(email: string, password: string): Observable<LoginResponse> {
    return this.http.post<LoginResponse>(
      '/api/auth/login',
      { email, password },
      { withCredentials: true }
    );
  }

  me(): Observable<MeResponse> {
    return this.http.get<MeResponse>('/api/auth/me', { withCredentials: true });
  }

  logout(): Observable<void> {
    return this.http.post<void>('/api/auth/logout', {}, { withCredentials: true });
  }
}
