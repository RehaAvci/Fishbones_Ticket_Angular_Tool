import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';

// Shared model used across the app
export interface Bone {
  id: string;
  label: string;
  info?: string | null;
  parentId?: string | null;
  // optional: category?: string; // enable if you persist categories
}

export interface Diagram {
  id: string;
  name: string;
  effect: string;
  bones: Bone[];
  role?: 'OWNER' | 'EDITOR' | 'VIEWER'; // included when fetched via /shared or if backend adds it
}

@Injectable({ providedIn: 'root' })
export class DiagramsService {
  constructor(private http: HttpClient) {}

  listMine(): Observable<Diagram[]> {
    return this.http.get<Diagram[]>('/api/diagrams/mine', { withCredentials: true });
  }

  listShared(): Observable<(Diagram & { role: 'VIEWER' | 'EDITOR' })[]> {
    return this.http.get<(Diagram & { role: 'VIEWER' | 'EDITOR' })[]>('/api/diagrams/shared', { withCredentials: true });
  }

  create(name: string, effect: string): Observable<Diagram> {
    return this.http.post<Diagram>('/api/diagrams', { name, effect }, { withCredentials: true });
  }

  get(id: string): Observable<Diagram> {
    return this.http.get<Diagram>(`/api/diagrams/${id}`, { withCredentials: true });
  }

  /**
   * Simple rename: preferred if your backend supports PATCH { name }.
   */
  rename(id: string, name: string): Observable<Diagram> {
    return this.http.patch<Diagram>(`/api/diagrams/${id}`, { name }, { withCredentials: true });
  }

  /**
   * Robust rename that tries several common API shapes:
   *   1) PATCH /api/diagrams/:id  { name }
   *   2) PATCH /api/diagrams/:id  { title }
   *   3) POST  /api/diagrams/:id/rename  { name }
   *   4) GET   /api/diagrams/:id  -> PUT /api/diagrams/:id  { ...diagram, name }
   *
   * Use this from the list/editor if you're unsure which route your backend exposes.
   */
  renameSmart(id: string, name: string): Observable<Diagram> {
    const opts = { withCredentials: true } as const;

    // 1) PATCH {name}
    return this.http.patch<Diagram>(`/api/diagrams/${id}`, { name }, opts).pipe(
      catchError(err1 =>
        // 2) PATCH {title}
        this.http.patch<Diagram>(`/api/diagrams/${id}`, { title: name }, opts).pipe(
          catchError(err2 =>
            // 3) POST /rename {name}
            this.http.post<Diagram>(`/api/diagrams/${id}/rename`, { name }, opts).pipe(
              catchError(err3 =>
                // 4) PUT full object (GET then PUT with new name)
                this.http.get<Diagram>(`/api/diagrams/${id}`, opts).pipe(
                  switchMap(diag =>
                    this.http.put<Diagram>(
                      `/api/diagrams/${id}`,
                      { ...diag, name },
                      opts
                    )
                  ),
                  // If PUT fails too, surface the first/most relevant error
                  catchError(() => throwError(() => err1 || err2 || err3))
                )
              )
            )
          )
        )
      )
    );
  }

 // diagrams.ts
  saveSmart(id: string, full: Diagram): Observable<Diagram> {
    const opts = { withCredentials: true } as const;
    return this.http.patch<Diagram>(`/api/diagrams/${id}`, full, opts).pipe(
      catchError(() => this.http.put<Diagram>(`/api/diagrams/${id}`, full, opts))
    );
  }


  remove(id: string): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`/api/diagrams/${id}`, { withCredentials: true });
  }

  /** Share by userId (owner-only) */
  share(id: string, userId: string, role: 'VIEWER' | 'EDITOR') {
    return this.http.post(`/api/diagrams/${id}/permissions`, { userId, role }, { withCredentials: true });
  }

  /**
   * Share by email (owner-only). Use this if your backend implements:
   * POST /api/diagrams/:id/permissions/by-email  { email, role }
   * If your server only supports userId, keep using share().
   */
  shareByEmail(id: string, email: string, role: 'VIEWER' | 'EDITOR') {
    return this.http.post(`/api/diagrams/${id}/permissions/by-email`, { email, role }, { withCredentials: true });
  }
}
