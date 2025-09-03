import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';

// ✅ make sure this path matches your actual auth.ts
import { AuthService, LoginResponse, MeResponse } from '../auth';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  styleUrls: ['./login.scss'],
  template: `
  <!-- Gradient banner (matches diagram list page) -->
  <div class="dl-banner">
    <div class="dl-banner-content">
      <h1 class="dl-title dl-title--on-banner">
        <mat-icon class="lock-icon" aria-hidden="true">lock</mat-icon>
        Sign in
      </h1>
      <div class="spacer"></div>
    </div>
  </div>

  <div class="dl-container">
    <div class="auth-card" role="dialog" aria-labelledby="authHeading" aria-describedby="authDesc">
      <h2 id="authHeading" class="auth-title">Welcome back!</h2>
      <p id="authDesc" class="sr-only">Enter your email and password to sign in.</p>

      <form #f="ngForm" (ngSubmit)="submit()" class="auth-form" novalidate>
        <label class="field">
          <span class="label">Email</span>
          <input
            type="email"
            name="email"
            [(ngModel)]="email"
            required
            autocomplete="username"
            placeholder="you@example.com"
            [disabled]="loading"
          />
        </label>

        <label class="field">
          <span class="label">Password</span>
          <input
            type="password"
            name="password"
            [(ngModel)]="password"
            required
            autocomplete="current-password"
            placeholder="Password"
            [disabled]="loading"
          />
        </label>

        <div class="actions">
          <button
            type="submit"
            class="btn-primary"
            [disabled]="f.invalid || loading"
            [attr.aria-busy]="loading ? 'true' : null">
            {{ loading ? 'Signing in…' : 'Sign in' }}
          </button>
        </div>

        <div *ngIf="error" class="form-error" role="alert">{{ error }}</div>
      </form>
    </div>
  </div>
  `
})
export class LoginComponent {
  email = '';
  password = '';
  loading = false;
  error = '';

  constructor(private auth: AuthService, private router: Router) {}

  submit() {
    if (this.loading) return;
    this.loading = true;
    this.error = '';

    this.auth.login(this.email.trim(), this.password).subscribe({
      next: (_res: LoginResponse) => {
        this.loading = false;
        this.router.navigate(['/diagrams']);
      },
      error: (e: any) => {
        this.loading = false;
        this.error = e?.error?.message || e?.error?.error || e?.message || 'Login failed';
      },
    });
  }
}
