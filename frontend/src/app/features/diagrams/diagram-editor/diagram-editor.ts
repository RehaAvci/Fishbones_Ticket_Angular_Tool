import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { DiagramsService, Diagram, Bone } from '../diagrams';
import { FishboneRenderer } from '../fishbone-renderer/fishbone-renderer';
import { RouterModule } from '@angular/router'; 
import { MatIconModule } from '@angular/material/icon';
import { makeSixMBones } from './diagram-preset'; // <-- adjust the path
import { switchMap, finalize } from 'rxjs/operators';

declare const crypto: any;

@Component({
  selector: 'app-diagram-editor',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, FishboneRenderer, MatIconModule],
  templateUrl: './diagram-editor.html',
  styles: [`
    .editor-wrap { position: relative; }

    .toolbar {
      margin: 0 24px 16px 24px;
      display: flex;
      gap: 30px;
      align-items: center;
      flex-wrap: wrap;
    }

    .btn {
      padding: 8px 20px;
      border-radius: 6px;
      border: 0px;
      background: #f7f7f7;
      cursor: pointer;
      letter-spacing: 0.5px;
      font-weight: bold;
      font-family: 'Open Sans';
      font-size: 14px;
    }

    .btn.primary { background: #41007f; color: #fff;}
    .btn.secondary { background: #00a7e1; color: #fff;}
    .btn:disabled { opacity: .5; cursor: default; }

    .hint { color:#667085; font-size:12px; margin-left:8px; }

    .popover {
      position: absolute;
      z-index: 10;
      width: 340px;
      max-width: min(92vw, 380px);
      background: #fff;
      border: 1px solid #dcdcdc;
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0,0,0,.12);
      padding: 12px;
      pointer-events: auto;
    }
    .popover, .popover * { box-sizing: border-box; }

    .popover h4 { margin: 0 0 8px; font-size: 14px; font-weight: 600; }

    .row { display: flex; flex-direction: column; gap: 8px; }
    .row input {
      width: 100%; max-width: 100%;
      padding: 8px 10px; border: 1px solid #cfd4dc; border-radius: 6px;
      font: 13px/1.25 system-ui, -apple-system, "Segoe UI", Roboto, Arial;
    }
    .row input:focus {
      outline: none; border-color: #0a58ca; box-shadow: 0 0 0 2px rgba(10,88,202,.15);
    }
    .row .actions { display: flex; gap: 8px; margin-top: 2px; justify-content: flex-end; flex-wrap: wrap; }

    /* Container row */
    .editor-header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin: 16px 24px 16px 24px;
    }

    /* Each white box */
    .editor-header-box {
      display: flex;
      align-items: center;
      gap: 8px;

      background: #fff;
      border: 1px solid #ddd;
      border-radius: 8px;
      padding: 12px 16px;
      box-shadow: 0 2px 6px rgba(0,0,0,0.05);
      box-sizing: border-box; 
      min-height: 40px;     
    }

    .editor-header-box--right{
      padding: 12px 16px 12px 20px;
      gap: 16px;
    }

    .page-title {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
    }

    .title-input {
      padding: 6px 10px;
      border: 1px solid #cfd4dc;
      border-radius: 6px;
      font-size: 16px;
    }

    /* Icon button variants */
    .btn-icon {
      background: none;
      border: none;
      padding: 4px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .btn-icon--primary mat-icon   { color: #333; font-size: 22px; }
    .btn-icon--secondary mat-icon { color: #888; font-size: 22px; }
    .btn-icon--primary:hover mat-icon   { color: #000; }
    .btn-icon--secondary:hover mat-icon { color: #555; }

    .btn.outline {
      border: 1px solid #555;
      border-radius: 6px;
      background-color: white;
    }

    .profile-btn mat-icon {
      font-size: 32px;
      width: 32px;
      height: 32px;
      line-height: 1;
      display: block; /* avoids extra baseline space */
    }
  `]
})
export class DiagramEditor implements OnInit, OnDestroy {
  diagram?: Diagram;
  selectedId: string | null = null;
  editingName = false;
  private FORCE_RELOAD_AFTER_SAVE = true;

  // Editors
  editingEffect = false;
  editing?: Bone;

  // (kept for legacy anchored popovers; safe to remove if unused in template)
  panelX = 0;
  panelY = 0;
  effectPanelX = 0;
  effectPanelY = 0;

  savedAt = '';
  saving = false;
  private lastSaveSig = '';

  // === SHARE STATE ===
  shareOpen = false;
  shareX = 0;
  shareY = 0;
  shareEmail = '';
  shareRole: 'VIEWER' | 'EDITOR' = 'EDITOR';
  shareLoading = false;
  shareError = '';
  shareSuccess = '';

  // ✅ FIX: these were both '#panel' before
  @ViewChild('sharePanel') sharePanelRef?: ElementRef<HTMLElement>;
  @ViewChild('panel') panelRef?: ElementRef<HTMLElement>;

  @ViewChild(FishboneRenderer) renderer?: FishboneRenderer;

  // --- tiny guard to ignore stray effectClick immediately after a bone click ---
  private ignoreEffectClicksUntil = 0;
  private setEffectGuard(ms = 250) {
    this.ignoreEffectClicksUntil = Date.now() + ms;
  }

  constructor(private route: ActivatedRoute, private svc: DiagramsService) {}

  ngOnInit() {
    const id = this.route.snapshot.paramMap.get('id')!;
    this.svc.get(id).subscribe(d => {
      // If backend returns empty bones for new diagrams, seed with the preset.
      if (!d.bones || d.bones.length === 0) {
        d = { ...d, bones: makeSixMBones() };
      }
      this.diagram = d;
    });
  }

  ngOnDestroy() {}

  /** Force a new bones reference so <app-fishbone-renderer> re-renders */
  private bumpBones() {
    if (!this.diagram) return;
    this.diagram = {
      ...this.diagram,
      bones: [...this.diagram.bones]   // <-- new array reference
    };
  }

  @HostListener('document:mousedown', ['$event'])
  onDocDown(ev: MouseEvent) {
    const panelEl = this.panelRef?.nativeElement;
    const shareEl = this.sharePanelRef?.nativeElement;
    const target = ev.target as Node;

    // If click is inside any open editor panel, ignore
    if (panelEl && panelEl.contains(target)) return;
    if (shareEl && shareEl.contains(target)) return;

    if (this.editing) this.editing = undefined;
    if (this.editingEffect) this.editingEffect = false;
    if (this.shareOpen) this.shareOpen = false;
  }

  toggleShare(ev: MouseEvent) {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.shareX = r.left - 200;
    this.shareY = r.bottom + 8;
    this.shareOpen = !this.shareOpen;
    this.shareError = '';
    this.shareSuccess = '';

    if (this.shareOpen) {
      // focus the email field for quick typing
      setTimeout(() => this.sharePanelRef?.nativeElement.querySelector('input')?.focus(), 0);
    }
  }

  // Submit to backend (email-based share)
  shareInvite() {
    if (!this.diagram || !this.shareEmail) return;
    this.shareLoading = true;
       this.shareError = '';
    this.shareSuccess = '';

    this.svc.shareByEmail(this.diagram.id, this.shareEmail.trim(), this.shareRole)
      .subscribe({
        next: (_resp) => {
          this.shareLoading = false;
          this.shareSuccess = `Shared with ${this.shareEmail}`;
          this.savedAt = this.shareSuccess; // reuse your hint area
          // optional: close shortly after success
          setTimeout(() => { this.shareOpen = false; }, 700);
          this.shareEmail = '';
        },
        error: (err) => {
          this.shareLoading = false;
          this.shareError = this.humanizeShareError(err);
        }
      });
  }

  private humanizeShareError(err: any): string {
    const msg = err?.error?.message || err?.message || String(err);
    if (/not\s*found/i.test(msg)) return 'User not found.';
    if (/already|exists/i.test(msg)) return 'This user already has access.';
    if (/forbidden|denied|owner/i.test(msg)) return 'You don’t have permission to share this diagram.';
    return 'Could not share right now.';
  }

  // ====== EDITOR OPENERS (now robust against stray effect re-fires) ======

  openEditor(e: { id: string; x: number; y: number }) {
    if (!this.diagram) return;
    const bone = this.diagram.bones.find(b => b.id === e.id);
    if (!bone) return;
    this.selectedId = e.id;
    this.editingEffect = false;     // ensure effect editor is closed
    this.setEffectGuard();          // briefly ignore effect clicks
    this.editing = { ...bone };     // work on a copy
    this.panelX = e.x;
    this.panelY = e.y;
  }

  applyAndClose() {
    if (!this.diagram || !this.editing) { this.editing = undefined; return; }
    const idx = this.diagram.bones.findIndex(b => b.id === this.editing!.id);
    if (idx >= 0) this.diagram.bones[idx] = { ...this.editing! };
    this.editing = undefined;
    this.bumpBones(); // <-- trigger re-draw
    this.renderer?.refresh(); // redraw after local bone changes (keeps UI consistent)
  }

  openEffectEditor(e: { clientX:number; clientY:number; containerX:number; containerY:number }) {
    // If we just opened a bone editor, ignore a stray effect click (e.g., from a redraw)
    if (Date.now() < this.ignoreEffectClicksUntil) return;

    // If a bone editor is open, don't switch to effect editor unless you really want to
    if (this.editing) return;

    // open effect editor
    this.editing = undefined;          // don’t show both at once
    this.editingEffect = true;

    // legacy anchored positions (safe to keep; ignored if you use fixed/side panel)
    this.effectPanelX = e.containerX - 400;
    this.effectPanelY = e.containerY;
  }

  applyEffectAndClose() {
    // local diagram.effect is already updated via [(ngModel)]
    this.renderer?.refresh();     // <<< immediate UI refresh for effect box
    this.save();                  // persist and then refresh again on success
    this.editingEffect = false;
  }

  addRoot() {
    if (!this.diagram) return;
    const id = crypto.randomUUID();
    this.diagram.bones.push({ id, parentId: null, label: 'New cause', info: '' });
    this.selectedId = id;
    this.bumpBones(); // <-- trigger re-draw
    this.renderer?.refresh();
  }

  addChild() {
    if (!this.diagram || !this.selectedId) return;
    const id = crypto.randomUUID();
    this.diagram.bones.push({ id, parentId: this.selectedId, label: 'New sub-bone', info: '' });
    this.bumpBones(); // <-- trigger re-draw
    this.renderer?.refresh();
  }

  remove() {
    if (!this.diagram || !this.selectedId) return;
    const id = this.selectedId;
    const toDelete = new Set<string>([id]);
    const kids = (pid: string) => this.diagram!.bones.filter(b => b.parentId === pid).map(b => b.id);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const c of kids(cur)) { if (!toDelete.has(c)) { toDelete.add(c); stack.push(c); } }
    }
    this.diagram.bones = this.diagram.bones.filter(b => !toDelete.has(b.id));
    this.selectedId = null;
    this.editing = undefined;
    this.bumpBones(); // <-- trigger re-draw
    this.renderer?.refresh();
  }

  save() {
  if (!this.diagram) return;

  // stable full snapshot to avoid mutating the in-flight payload
  const body = JSON.parse(JSON.stringify(this.diagram)) as Diagram;

  // dedupe & single-flight
  const sig = JSON.stringify(body);
  if (this.saving || sig === this.lastSaveSig) return;

  this.saving = true;
  this.lastSaveSig = sig;

  this.svc.saveSmart(body.id, body)
    .pipe(
      // fetch the canonical, server-updated diagram so the client can't drift
      switchMap(saved => this.svc.get(saved.id)),
      finalize(() => { this.saving = false; })
    )
    .subscribe({
      next: (fresh) => {
        if (this.FORCE_RELOAD_AFTER_SAVE) {
          // hard guarantee: reload the whole tab so nothing stale remains
          window.location.reload();
          return; // stop here
        }

        // (If not reloading) update in place:
        this.diagram = fresh;
        this.bumpBones();                 // new array ref for bones -> triggers child OnChanges
        this.renderer?.refresh();         // explicit redraw for safety
        this.savedAt = new Date().toLocaleTimeString();
        this.lastSaveSig = JSON.stringify(fresh); // update dedupe baseline
      },
      error: (e) => {
        console.error('Save/refresh failed:', e);
        this.lastSaveSig = ''; // allow retry
      }
    });
}
}