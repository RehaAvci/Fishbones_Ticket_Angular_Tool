import { Component, OnInit, OnDestroy, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../auth/auth';
import { Router } from '@angular/router';
import { DiagramsService, Diagram } from '../diagrams';
import { MatIconModule } from '@angular/material/icon';

type UIDiagram = Diagram & {
  updatedAt?: string | Date;
  modifiedAt?: string | Date;
  updated?: string | Date;
  modified?: string | Date;
  lastEdited?: string | Date;
  ownerName?: string;
  owner?: string;
  role?: string;
};

type SortKey = 'name' | 'edited' | 'owner';
type SortDir = 'asc' | 'desc';

@Component({
  selector: 'app-diagram-list',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  templateUrl: './diagram-list.html',
  styleUrls: ['./diagram-list.scss'],
}) 
export class DiagramList implements OnInit, OnDestroy {
  mine: UIDiagram[] = [];
  shared: UIDiagram[] = [];
  name = '';
  effect = '';
  errorMessage = '';
  profileMenuOpen = false;
  creating = false;
  user: { displayName?: string } = { displayName: 'You' }; // replace with real user later

  private readonly DEFAULT_NAME = 'Untitled Diagram';
  private readonly DEFAULT_EFFECT = 'Effect';

  // menu state
  openMenuId: string | null = null;

  

  // sorting state
  sortKey: SortKey = 'edited';
  sortDir: SortDir = 'desc';

  // ===== RENAME STATE =====
  renameOpen = false;
  renameX = 0;
  renameY = 0;
  renameFor?: UIDiagram;
  renameName = '';
  renameLoading = false;
  renameError = '';

  // Popover element refs (used by outside-click handler)
  @ViewChild('renamePanel') renamePanelRef?: ElementRef<HTMLElement>;

  constructor(private svc: DiagramsService, private router: Router, private auth: AuthService) {}

  ngOnInit() {
    this.load();
    document.addEventListener('click', this.handleDocClick, true); // capture phase
  }

  ngOnDestroy() {
    document.removeEventListener('click', this.handleDocClick, true);
  }

  // Close menus/popovers on outside click, but ignore clicks inside rename panel
  private handleDocClick = (e: MouseEvent) => {
    const target = e.target as Node;
    // If clicking inside the rename panel, don't close it
    if (this.renameOpen && this.renamePanelRef?.nativeElement?.contains(target)) {
      return;
    }
    this.openMenuId = null;
    this.profileMenuOpen = false;
    this.renameOpen = false;
  };

  // ---------- sorting ----------
  sortBy(key: SortKey) {
    if (this.sortKey === key) {
      this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortKey = key;
      this.sortDir = key === 'name' ? 'asc' : 'desc'; // sensible defaults
    }
  }

  ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    if (this.sortKey !== key) return 'none';
    return this.sortDir === 'asc' ? 'ascending' : 'descending';
  }

  get itemsSorted(): UIDiagram[] {
    const items = [...this.mine, ...this.shared];
    const dir = this.sortDir === 'asc' ? 1 : -1;

    return items.sort((a, b) => {
      if (this.sortKey === 'name') {
        const an = (a.name || '').toLowerCase();
        const bn = (b.name || '').toLowerCase();
        return an < bn ? -1 * dir : an > bn ? 1 * dir : 0;
      }

      if (this.sortKey === 'owner') {
        const ao = this.ownerOf(a).toLowerCase();
        const bo = this.ownerOf(b).toLowerCase();
        return ao < bo ? -1 * dir : ao > bo ? 1 * dir : 0;
      }

      // edited
      const ad = this.lastEdited(a)?.getTime() ?? 0;
      const bd = this.lastEdited(b)?.getTime() ?? 0;
      return ad < bd ? -1 * dir : ad > bd ? 1 * dir : 0;
    });
  }

  // ---------- helpers ----------
  trackById = (_: number, d: { id: string }) => d.id;

  toggleMenu(id: string, e: MouseEvent) {
    e.stopPropagation();
    this.openMenuId = this.openMenuId === id ? null : id;
  }

  closeMenu() { this.openMenuId = null; }

  lastEdited(d: Diagram): Date | null {
    const x: any = d;
    const v = x.updatedAt ?? x.modifiedAt ?? x.updated ?? x.modified ?? x.lastEdited;
    return v ? new Date(v) : null;
  }

  ownerOf(d: Diagram): string {
    const x: any = d;
    return x.ownerName ?? x.owner ?? 'Unknown';
  }

  // ---------- data load ----------
  load() {
    this.errorMessage = '';

    this.svc.listMine().subscribe({
      next: xs => { this.mine = xs.map(d => this.decorate(d, /* isMine */ true)); },
      error: e => { this.errorMessage = e?.error?.error || 'Failed to load diagrams'; }
    });

    this.svc.listShared().subscribe({
      next: xs => { this.shared = xs.map(d => this.decorate(d, /* isMine */ false)); },
      error: e => { this.errorMessage = e?.error?.error || 'Failed to load shared diagrams'; }
    });
  }

  // ---------- CRUD ----------
  create() {
    if (this.creating) return;
    this.errorMessage = '';
    this.creating = true;

    this.svc.create(this.DEFAULT_NAME, this.DEFAULT_EFFECT).subscribe({
      next: d => {
        this.creating = false;
        this.router.navigate(['/diagrams', d.id]);
        this.load();
      },
      error: e => {
        this.creating = false;
        this.errorMessage = e?.error?.error || 'Create failed';
      }
    });
  }

  open(id: string) { this.router.navigate(['/diagrams', id]); }

// add near your other fields
private deletingIds = new Set<string>();
isDeleting = (id: string) => this.deletingIds.has(id);

// replace your existing del(id) with this
del(id: string) {
  // no confirm() — delete immediately
  if (this.deletingIds.has(id)) return;
  this.deletingIds.add(id);

  // optimistic UI: remove from arrays right away
  const prevMine   = this.mine;
  const prevShared = this.shared;
  this.mine   = this.mine.filter(x => x.id !== id);
  this.shared = this.shared.filter(x => x.id !== id);

  this.svc.remove(id).subscribe({
    next: () => {
      this.deletingIds.delete(id);
      // success: nothing else to do
    },
    error: (e) => {
      // revert optimistic change on error
      this.mine   = prevMine;
      this.shared = prevShared;
      this.deletingIds.delete(id);
      this.errorMessage = e?.error?.message || e?.error?.error || e?.message || 'Delete failed';
      console.error('Delete failed:', e);
    }
  });
}


  // Legacy handlers (kept for safety). Rename now opens a popover.
  rename(d: Diagram) { this.openRename(d as UIDiagram); }

  // ===== RENAME FLOW =====

  /** Open the Rename popover near the kebab/menu (or center if no event). */
  openRename(d: UIDiagram, ev?: MouseEvent) {
    this.closeMenu();

    const PANEL_W = Math.min(340, Math.floor(window.innerWidth * 0.92));
    const M = 12;

    let left: number;
    let top: number;

    if (ev && ev.currentTarget) {
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      // right-align to the kebab, then clamp
      left = r.right - PANEL_W;
      left = Math.max(M, Math.min(left, window.innerWidth - PANEL_W - M));

      // place below; flip above if too close to bottom
      const EST_H = 160;
      top = r.bottom + 8;
      if (top + EST_H > window.innerHeight - M) {
        top = Math.max(M, r.top - EST_H - 8);
      }
    } else {
      // fallback: center-ish
      left = Math.max(M, Math.floor((window.innerWidth - PANEL_W) / 2));
      top = Math.max(M, 120);
    }

    this.renameFor = d;
    this.renameName = d.name || '';
    this.renameX = Math.round(left);
    this.renameY = Math.round(top);
    this.renameOpen = true;

    // focus the input on next tick (HTML uses #renamePanel)
    queueMicrotask(() => this.renamePanelRef?.nativeElement.querySelector('input')?.focus());
  }

  /** Apply rename via backend, then update the local arrays. */
applyRename() {
  if (!this.renameFor) return;
  const id = this.renameFor.id;
  const name = (this.renameName || '').trim();
  if (!name) { this.renameError = 'Name is required.'; return; }

  this.renameLoading = true;
  this.renameError = '';

  // ⬇️ Use the smart rename (will try multiple endpoints/payloads)
  this.svc.renameSmart(id, name).subscribe({
    next: (updated) => {
      const newName = updated?.name ?? name;

      // update mine/shared in place + lastEdited for sorting
      const up = (arr: UIDiagram[]) => {
        const i = arr.findIndex(x => x.id === id);
        if (i >= 0) arr[i] = { ...arr[i], name: newName, lastEdited: new Date() };
      };
      up(this.mine);
      up(this.shared);

      this.renameLoading = false;
      this.renameOpen = false;
    },
    error: (e) => {
      this.renameLoading = false;

      // Log full error to help debug quickly
      console.error('Rename failed:', e);

      // Pull a human-friendly message if the server provided one
      const serverMsg =
        e?.error?.message ||
        e?.error?.error ||
        e?.message ||
        (typeof e === 'string' ? e : '');

      // Map some common cases; otherwise show the server message (or our fallback)
      if (/forbidden|denied|unauthoriz/i.test(serverMsg)) {
        this.renameError = 'You do not have permission to rename this diagram.';
      } else if (/not\s*found|404/i.test(serverMsg)) {
        this.renameError = 'Diagram not found.';
      } else if (/conflict|409|duplicate/i.test(serverMsg)) {
        this.renameError = 'A diagram with this name already exists.';
      } else if (/too\s*long|length|422|invalid/i.test(serverMsg)) {
        this.renameError = 'Name is invalid or too long.';
      } else if (serverMsg) {
        this.renameError = serverMsg; // show the real backend message
      } else {
        this.renameError = 'Could not rename right now.';
      }
    }
  });
  
}


  private decorate(d: Diagram, isMine: boolean): UIDiagram {
    const anyD: any = d;
    const ownerName =
      isMine
        ? 'You'
        : anyD.ownerName ||
          anyD.owner ||
          anyD.createdByName ||
          anyD.createdBy?.name ||
          anyD.ownerEmail ||
          anyD.createdByEmail ||
          'Unknown';

    const lastEdited =
      anyD.updatedAt ?? anyD.modifiedAt ?? anyD.updated ?? anyD.modified ?? anyD.lastEdited ?? null;

    return { ...(d as UIDiagram), ownerName, lastEdited };
  }

  toggleProfileMenu(e: MouseEvent) {
    e.stopPropagation();
    this.profileMenuOpen = !this.profileMenuOpen;
  }

  switchProfile() {
    this.profileMenuOpen = false;
    // TODO: navigate to your profile switcher route or open a dialog
    console.log('Switch profile clicked');
  }

  logout() {
    // close the menu for instant UI feedback
    this.profileMenuOpen = false;

    // Call the API to clear the session, then route to login.
    this.auth.logout().subscribe({
      next: () => this.router.navigate(['/login']),
      error: () => {
        // Even if the API fails (e.g., already logged out), send them to login.
        this.router.navigate(['/login']);
      }
    });
  }
}
