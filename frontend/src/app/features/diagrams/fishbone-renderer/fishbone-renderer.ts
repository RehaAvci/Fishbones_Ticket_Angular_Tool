import {
  Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy,
  Output, SimpleChanges, ViewChild, AfterViewInit
} from '@angular/core';
// Keeping these imports in case you wire up CDK Overlay in the parent.
// If your tsconfig uses noUnusedLocals and this causes errors, you can safely remove them.
import { Overlay, OverlayRef, FlexibleConnectedPositionStrategy, ConnectedPosition } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import * as d3 from 'd3';
import { Bone } from '../diagrams';
import { MatIconModule } from '@angular/material/icon';

type BoneEx = Bone & { depth?: number; category?: string };

@Component({
  selector: 'app-fishbone-renderer',
  standalone: true,
  imports: [MatIconModule],
  template: `
  <div class="fb-wrap">
    <div class="fb-toolbar">
      <div class="zoom-box">
        <button type="button" class="zoom-btn" (click)="zoomOut()" [disabled]="zoom<=MIN_ZOOM" aria-label="Zoom out">
          <mat-icon>zoom_out</mat-icon>
        </button>
        <button type="button" class="zoom-btn" (click)="zoomIn()"  [disabled]="zoom>=MAX_ZOOM" aria-label="Zoom in">
          <mat-icon>zoom_in</mat-icon>
        </button>
      </div>
    </div>
    <div #host class="fb-host" (wheel)="onWheel($event)" ></div>
  </div>`,
  styles: [`
    .fb-toolbar { position: absolute; right: 10px; top: 8px; z-index: 2; }
    .zoom-box {
      display: inline-flex; align-items: center; gap: 0; background: #fff;
      border: 1px solid #ddd; border-radius: 8px; padding: 6px;
      box-shadow: 0 2px 6px rgba(0,0,0,0.05); height: 44px; box-sizing: border-box;
    }
    .zoom-btn {
      appearance: none; border: 0; background: transparent; padding: 6px 10px;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; transition: background-color .15s ease, opacity .15s ease;
      height: 32px; line-height: 1;
    }
    .zoom-btn + .zoom-btn { border-left: 1px solid #ddd; }
    .zoom-btn .mat-icon { color: #555; font-size: 26px; line-height: 1; display: block; }
    .zoom-btn:disabled { opacity: .45; cursor: default; }
    .zoom-btn:disabled:hover { background: transparent; }

    .fb-wrap { position: relative; width: calc(100% - 48px); margin: 0 24px; }
    .fb-host { width: 100%; min-height: 70vh; height: 100%; overflow: hidden; }
    svg { display: block; }
    text { font: 13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, Arial; letter-spacing: .2px; }
  `]
})
export class FishboneRenderer implements OnChanges, AfterViewInit, OnDestroy {
  @ViewChild('host', { static: true }) host!: ElementRef<HTMLDivElement>;

  @Input() bones: Bone[] = [];
  @Input() effect = '';
  @Input() selectedId: string | null = null;
  /** What to do after click: 'none' | 'redraw' | 'page' */
  @Input() refreshOnClick: 'none' | 'redraw' | 'page' = 'redraw';

  // Emits logical SVG coords (for your data updates)
  @Output() boneClick = new EventEmitter<{ id: string; x: number; y: number }>();

  // Emits viewport/container pixel coords (for overlay/popup positioning)
  @Output() boneClickUI = new EventEmitter<{
    id: string;
    clientX: number; clientY: number; // viewport pixels
    containerX: number; containerY: number; // relative to .fb-host
  }>();

  @Output() effectClick = new EventEmitter<{
    clientX: number; clientY: number; containerX: number; containerY: number;
  }>();

      // inside export class FishboneRenderer { ... }
    public refresh() {
      // defensive: only redraw if the SVG is mounted
      if (this.svg) this.draw();
    }


  private postClickRefresh() {
  if (this.refreshOnClick === 'redraw') {
    // UI-level refresh: recompute + rerender
    this.draw();
  } else if (this.refreshOnClick === 'page') {
    // Full browser reload (expensive; only if you truly need it)
    window.location.reload();
  }
}

  // Track currently-open editors so we can re-emit centered UI positions on redraw
  private openBoneId: string | null = null;
  private effectEditorOpen = false;

  // Base logical canvas (height grows dynamically; width now measured from content)
  private BASE_W = 1620;
  private BASE_H = 800;

  // Zoom
  readonly MIN_ZOOM = 0.5;
  readonly MAX_ZOOM = 2.5;
  readonly ZOOM_STEP = 0.15;
  zoom = 1;

  // Children side: 0 = alternate, +1 = all to right, -1 = all to left
  private readonly CHILD_DIR: 0 | 1 | -1 = 1;

  private svg?: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  private rootG?: d3.Selection<SVGGElement, unknown, null, undefined>;
  private measurer?: d3.Selection<SVGTextElement, unknown, null, undefined>;
  private resizeHandler = () => this.draw();

  ngAfterViewInit() {
    this.init();
    this.draw();
    window.addEventListener('resize', this.resizeHandler);
  }
  ngOnDestroy() { window.removeEventListener('resize', this.resizeHandler); }
  ngOnChanges(_ch: SimpleChanges) { if (this.svg) this.draw(); }

  // ---- Zoom handlers ----
  zoomIn()  { this.setZoom(Math.min(this.MAX_ZOOM, this.zoom + this.ZOOM_STEP)); }
  zoomOut() { this.setZoom(Math.max(this.MIN_ZOOM, this.zoom - this.ZOOM_STEP)); }
  zoomReset(){ this.setZoom(1); }
  onWheel(ev: WheelEvent) { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); Math.sign(ev.deltaY) > 0 ? this.zoomOut() : this.zoomIn(); } }
  onDblClick(_ev: MouseEvent) { this.zoomIn(); }
  private setZoom(z: number) { if (Math.abs(z - this.zoom) < 0.001) return; this.zoom = z; this.draw(); }

  // ---- Helpers ----
  private measureText(text: string, font: string): number {
    if (!this.measurer) {
      this.measurer = this.rootG!.append('text')
        .attr('x', -9999).attr('y', -9999)
        .style('visibility', 'hidden');
    }
    this.measurer.text(text || '').attr('style', `visibility:hidden; font:${font}`);
    try {
      const b = (this.measurer.node() as SVGTextElement).getBBox();
      return b?.width || 0;
    } catch { return 0; }
  }

  /** Wrap text into tspans; return number of lines. */
  private wrapTextWithLines(
    sel: d3.Selection<SVGTextElement, unknown, any, any>,
    text: string,
    maxWidth: number,
    lineHeight = 14
  ): number {
    sel.text('');
    const words = (text || '').split(/\s+/).filter(Boolean);
    let line: string[] = [];
    let lines = 1;
    let tspan = sel.append('tspan').attr('x', sel.attr('x')).attr('dy', 0).text('');
    for (const w of words) {
      line.push(w);
      tspan.text(line.join(' '));
      const width = (tspan.node() as SVGTextElement).getComputedTextLength();
      if (width > maxWidth && line.length > 1) {
        line.pop();
        tspan.text(line.join(' '));
        line = [w];
        tspan = sel.append('tspan')
          .attr('x', sel.attr('x'))
          .attr('dy', lineHeight)
          .text(w);
        lines++;
      }
    }
    return lines;
  }

  private pointToSegDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const A = px - x1, B = py - y1, C = x2 - x1, D = y2 - y1;
    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let t = lenSq ? dot / lenSq : -1;
    t = Math.max(0, Math.min(1, t));
    const ex = x1 + t * C, ey = y1 + t * D;
    const dx = px - ex, dy = py - ey;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // ---- Collision helpers (labels) ----
  private intersects(x:number,y:number,w:number,h:number,b:{x1:number;y1:number;x2:number;y2:number}) {
    return !(x+w < b.x1 || x > b.x2 || y+h < b.y1 || y > b.y2);
  }
  private placeBoxDirectional(
    x:number, y:number, w:number, h:number,
    boxes:Array<{x1:number;y1:number;x2:number;y2:number}>,
    dirY: -1|1, pad=4, clampY?: {min:number;max:number}
  ): number {
    const step = Math.max(6, pad);
    let k = 0;
    const maxIter = 400;
    const tryY = (yy:number) => {
      const cy = clampY ? Math.max(clampY.min, Math.min(clampY.max - h, yy)) : yy;
      for (const b of boxes) if (this.intersects(x, cy, w, h, b)) return null;
      return cy;
    };
    while (k < maxIter) {
      const dy = Math.floor(k/2 + 0.5) * step * (k % 2 === 0 ? dirY : -dirY);
      const candidate = tryY(y + dy);
      if (candidate !== null) {
        boxes.push({ x1:x, y1:candidate, x2:x+w, y2:candidate+h });
        return candidate;
      }
      k++;
    }
    const fallback = (clampY ? (dirY > 0 ? clampY.max - h : clampY.min) : y + dirY * 2000);
    boxes.push({ x1:x, y1:fallback, x2:x+w, y2:fallback+h });
    return fallback;
  }

  // ---- D3 render ----
  private init() {
    const el = this.host.nativeElement;
    this.svg = d3.select(el).append('svg');
    this.rootG = this.svg.append('g');
  }

  /** Unclamped horizontal min/max for one root (includes labels & hooks). */
  private measureRootMinMax(
    root: BoneEx,
    above: boolean,
    baseX: number,
    childrenOfFn: (id: string | null) => BoneEx[],
    fonts: { LABEL_FONT: string; INFO_FONT: string; GRAND_LABEL_FONT: string },
    geom: {
      ANGLE_DEG: number; SUB_ANGLE_DEG: number;
      CHILD_TICK_MIN: number; CHILD_TICK_MAX: number;
      LABEL_PAD_X: number; GRAND_LABEL_PAD: number;
      SUB_STEP_MIN: number; SUB_STEP_MAX: number;
      HOOK_STEM_MIN: number; HOOK_STEM_MAX: number; HOOK_CAP_LEN: number;
      CHILD_GAP_Y_BASE: number; CHILD_GAP_Y_FIRST: number; CHILD_STEP_T_MIN: number;
    }
  ): { minX: number; maxX: number } {
    const kids = childrenOfFn(root.id).sort((a, b) => a.label.localeCompare(b.label));
    if (!kids.length) return { minX: baseX, maxX: baseX };

    const rad = (above ? -geom.ANGLE_DEG : geom.ANGLE_DEG) * Math.PI / 180;
    const sinR = Math.abs(Math.sin(rad));
    const hookAng = (above ? -geom.SUB_ANGLE_DEG : geom.SUB_ANGLE_DEG) * Math.PI / 180;

    let tCum = 0;
    let prevReachY = 0;
    let minX = baseX, maxX = baseX;

    const stemAt = (gCount: number, dir: number) => (gIndex: number) => {
      const denom = Math.max(1, gCount - 1);
      const tRel = (dir > 0) ? ((gCount - 1 - gIndex) / denom) : (gIndex / denom);
      return geom.HOOK_STEM_MIN + tRel * (geom.HOOK_STEM_MAX - geom.HOOK_STEM_MIN);
    };

    for (let i = 0; i < kids.length; i++) {
      const dir = this.CHILD_DIR === 0 ? (i % 2 === 0 ? -1 : +1) : this.CHILD_DIR;

      const wantY = geom.CHILD_GAP_Y_BASE + (i === 0 ? geom.CHILD_GAP_Y_FIRST : 0) + prevReachY;
      const stepT = Math.max(geom.CHILD_STEP_T_MIN, wantY / (sinR || 1e-6));
      tCum += stepT;

      const cx = baseX + tCum * Math.cos(rad);

      const labelW = this.measureText(kids[i].label ?? '', fonts.LABEL_FONT);
      const infoW  = kids[i].info ? this.measureText(kids[i].info!, fonts.INFO_FONT) : 0;

      const minForText  = Math.max(geom.CHILD_TICK_MIN, Math.min(geom.CHILD_TICK_MAX, Math.max(labelW, infoW) + 2 * geom.LABEL_PAD_X));
      const gkids       = childrenOfFn(kids[i].id);
      const minForGKids = gkids.length ? (gkids.length + 1) * Math.max(geom.SUB_STEP_MIN, geom.SUB_STEP_MIN) : 0;

      const tickLenEst = Math.max(minForText, minForGKids);
      const x2 = cx + dir * tickLenEst;

      // child label footprint
      const maxTextWidth = Math.max(12, tickLenEst - 2 * geom.LABEL_PAD_X);
      const labelX = x2 + (dir > 0 ? -geom.LABEL_PAD_X : geom.LABEL_PAD_X);
      const labelBoxLeft  = Math.min(labelX, labelX - maxTextWidth);
      const labelBoxRight = Math.max(labelX, labelX + maxTextWidth);

      minX = Math.min(minX, x2, labelBoxLeft);
      maxX = Math.max(maxX, x2, labelBoxRight);

      // grandchildren hooks + labels
      if (gkids.length) {
        const subStep = Math.max(geom.SUB_STEP_MIN, Math.min(geom.SUB_STEP_MAX, tickLenEst / Math.max(1, gkids.length + 1)));
        const sAt = stemAt(gkids.length, dir);

        for (let g = 0; g < gkids.length; g++) {
          const s  = (g + 1) * subStep;
          const sx = cx + dir * s;
          const stemLen = sAt(g);
          const ex = sx + Math.cos(hookAng) * stemLen;
          const capX2 = ex + dir * geom.HOOK_CAP_LEN;

          const baseLx = capX2 + (dir > 0 ? geom.GRAND_LABEL_PAD : -geom.GRAND_LABEL_PAD);
          const wrapWidth = 260; // unconstrained wish
          const gcLeft  = Math.min(baseLx, baseLx - wrapWidth);
          const gcRight = Math.max(baseLx, baseLx + wrapWidth);

          minX = Math.min(minX, sx, ex, capX2, gcLeft);
          maxX = Math.max(maxX, sx, ex, capX2, gcRight);
        }

        const sinHook = Math.abs(Math.sin(hookAng));
        prevReachY = Math.max(prevReachY, sAt(0) * sinHook + 6);
      }
    }
    return { minX, maxX };
  }

  private draw() {
    if (!this.svg || !this.rootG) return;
    const BRANCH_X_SHIFT = 400; // try 40–140; higher = move branches further right
    const bones: BoneEx[] = (this.bones ?? []).map(b => ({ ...b }));
    
    const allRoots = bones
      .filter(b => !b.parentId)
      .sort((a, b) => a.label.localeCompare(b.label));

    // Split roots into lanes for symmetry
    const tops: BoneEx[] = [];
    const bottoms: BoneEx[] = [];
    allRoots.forEach((r, i) => (i % 2 === 0 ? tops : bottoms).push(r));

    // Layout constants (independent of width for now)
    const LEFT = 500, RIGHT_PAD_FOR_BASE = 40;
    const ROOT_LEN_MIN = 200;
    const ROOT_GAP_MIN = 40, ANGLE_DEG = 135;

    // Fonts & spacing
    const LABEL_FONT = '13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    const INFO_FONT  = '12px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    const LABEL_PAD_X = 45;
    const LABEL_PAD_Y = 1;
    const INFO_PAD_Y  = 12;
    const CHILD_TICK_MIN = 90;
    const CHILD_TICK_MAX = 440;

    const CHILD_GAP_Y_BASE = 50;
    const CHILD_GAP_Y_FIRST = 20;
    const CHILD_STEP_T_MIN = 30;

    // Grandchildren hooks
    const SUB_STEP_MIN = 14;
    const SUB_STEP_MAX = 28;
    const SUB_ATTACH_MIN = 22;
    const HOOK_STEM_MIN = 64;
    const HOOK_STEM_MAX = 140;
    const HOOK_CAP_LEN  = 45;
    const SUB_ANGLE_DEG = 60;
    const GRAND_LABEL_FONT = '12px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    const GRAND_INFO_FONT  = '11px/1.25 system-ui, -apple-system, "Segoe UI", Roboto, Arial';
    const GRAND_LINE_H = 15;
    const GRAND_LABEL_PAD = 8;
    // >>> NEW: spacing knobs for subbones <<<
    const SUB_SPACING_SCALE = 2;
    const SUB_EXTRA_GAP    = 3;
    const SUB_LABEL_VPAD   = 8;

    // Effect / separator
    const EFFECT_R = 80;
    const SEP_GAP  = 20;

    // Column planning for baseX (provisional, from BASE_W)
    const columns = Math.max(tops.length, bottoms.length, 1);
    const slots = Math.max(columns - 1, 1);
    const usableForGaps = Math.max(0, this.BASE_W - (LEFT + RIGHT_PAD_FOR_BASE + ROOT_LEN_MIN));
    const candidateGap = Math.floor(usableForGaps / slots);
    const GAP = Math.max(ROOT_GAP_MIN, candidateGap);

    // baseX positions used for BOTH measure + render passes
    const baseXs: number[] = [];
    for (let k = 0; k < columns; k++) baseXs.push(LEFT + BRANCH_X_SHIFT + k * GAP);

    // Build child map
    const byParent = new Map<string, BoneEx[]>();
    for (const b of bones) {
      const k = b.parentId ?? 'ROOT';
      const arr = byParent.get(k);
      if (arr) arr.push(b);
      else byParent.set(k, [b]);
    }
    const childrenOf = (id: string | null) => (byParent.get(id ?? 'ROOT') ?? []);

    // ---- Estimate vertical reach (center the spine) ----
    const LABEL_LINE_H = 14;
    const LABEL_OUT_PAD = 6;

    const estimateRootOutreach = (root: BoneEx, above: boolean): { up: number; down: number } => {
      const kids = childrenOf(root.id).sort((a, b) => a.label.localeCompare(b.label));
      if (!kids.length) return { up: 0, down: 0 };

      const rad = (above ? -ANGLE_DEG : ANGLE_DEG) * Math.PI / 180;
      const sinR = Math.abs(Math.sin(rad));
      const hookAngle = (above ? -SUB_ANGLE_DEG : SUB_ANGLE_DEG) * Math.PI / 180;
      const sinHook = Math.abs(Math.sin(hookAngle));

      let tCum = 0;
      let prevReachY = 0;
      let maxOutward = 0;

      for (let i = 0; i < kids.length; i++) {
        const dir = this.CHILD_DIR === 0 ? (i % 2 === 0 ? -1 : +1) : this.CHILD_DIR;

        const wantY = CHILD_GAP_Y_BASE + (i === 0 ? CHILD_GAP_Y_FIRST : 0) + prevReachY;
        const stepT = Math.max(CHILD_STEP_T_MIN, wantY / (sinR || 1e-6));
        tCum += stepT;

        const labelW = this.measureText(kids[i].label ?? '', LABEL_FONT);
        const infoW  = kids[i].info ? this.measureText(kids[i].info!, INFO_FONT) : 0;
        const minForText = Math.max(CHILD_TICK_MIN, Math.min(CHILD_TICK_MAX, Math.max(labelW, infoW) + 2 * LABEL_PAD_X));

        const gkids = childrenOf(kids[i].id);
        const subAttach = Math.max(SUB_STEP_MIN * SUB_SPACING_SCALE + SUB_EXTRA_GAP, SUB_ATTACH_MIN);
        const minForGKids = gkids.length ? (gkids.length + 1) * subAttach : 0;

        // no arbitrary clamp during estimation
        let tickLenEst = Math.max(minForText, minForGKids);

        const maxTextWidth = Math.max(12, tickLenEst - 2 * LABEL_PAD_X);
        const estLines = Math.max(1, Math.ceil(labelW / Math.max(12, maxTextWidth)));
        const labelOutward = estLines * LABEL_LINE_H + LABEL_OUT_PAD;

        let reachY = 0;
        if (gkids.length) {
          let stemLen = HOOK_STEM_MAX;
          reachY = Math.max(0, stemLen * sinHook) + 6;
        }

        const distY = tCum * sinR;
        const outward = distY + Math.max(reachY, labelOutward);
        maxOutward = Math.max(maxOutward, outward);

        prevReachY = reachY;
      }
      return above ? { up: maxOutward, down: 0 } : { up: 0, down: maxOutward };
    };

    let upMax = 0, downMax = 0;
    for (let k = 0; k < columns; k++) {
      const t = tops[k]; const b = bottoms[k];
      if (t) { const o = estimateRootOutreach(t, true);  upMax   = Math.max(upMax,   o.up); }
      if (b) { const o = estimateRootOutreach(b, false); downMax = Math.max(downMax, o.down); }
    }

    // ---- Balance vertical space across quadrants ----
// Current reach above/below the spine:
const up = Math.max(0, upMax);
const down = Math.max(0, downMax);

// Base padding you like on both sides
const BASE_PAD = 200;

// If one side is taller, grant the *other* side that delta as padding
const delta = Math.abs(up - down);
const LOPSIDED_PAD = 40; // optional
const padTop    = BASE_PAD + (down > up ? delta + LOPSIDED_PAD : 0);
const padBottom = BASE_PAD + (up > down ? delta + LOPSIDED_PAD : 0);


// Total logical height and spine position
const logicalH = Math.max(this.BASE_H, Math.ceil(padTop + up + down + padBottom));
// Keep the spine centered *visually*: distance to top == distance to bottom
const spineY   = Math.round(padTop + up);


    // ---- MEASURE PASS (horizontal, both sides) ----
    const fonts = { LABEL_FONT, INFO_FONT, GRAND_LABEL_FONT };
    const geom = {
      ANGLE_DEG, SUB_ANGLE_DEG,
      CHILD_TICK_MIN, CHILD_TICK_MAX,
      LABEL_PAD_X, GRAND_LABEL_PAD,
      SUB_STEP_MIN, SUB_STEP_MAX,
      HOOK_STEM_MIN, HOOK_STEM_MAX, HOOK_CAP_LEN,
      CHILD_GAP_Y_BASE, CHILD_GAP_Y_FIRST, CHILD_STEP_T_MIN
    };

    let measuredMinX = LEFT + BRANCH_X_SHIFT + ROOT_LEN_MIN;
    let measuredMaxX = LEFT + BRANCH_X_SHIFT + ROOT_LEN_MIN;
    for (let k = 0; k < columns; k++) {
      const baseX = baseXs[k];
      const t = tops[k]; const b = bottoms[k];
      if (t) {
        const mm = this.measureRootMinMax(t, true,  baseX, childrenOf, fonts, geom);
        measuredMinX = Math.min(measuredMinX, mm.minX);
        measuredMaxX = Math.max(measuredMaxX, mm.maxX);
      }
      if (b) {
        const mm = this.measureRootMinMax(b, false, baseX, childrenOf, fonts, geom);
        measuredMinX = Math.min(measuredMinX, mm.minX);
        measuredMaxX = Math.max(measuredMaxX, mm.maxX);
      }
    }

    // Build final width & right-side chrome from measured content width,
    // and shift the viewBox left if needed for left-growing content.
    const LEFT_PAD     = 40;  // breathing room on the left
    const RIGHT_UI_PAD = 40;
    // --- right-side chrome planning (replace the circle math) ---
const EFFECT_PAD   = 20;  // gap between separator and the effect box
const CHROME_PAD   = 40;  // breathing room to the right edge

// measure the effect label to size the box
const EFFECT_FONT  = '600 24px system-ui, -apple-system, "Segoe UI", Roboto, Arial';
const EFFECT_TXT   = this.effect || 'troubleshoot';
const EFFECT_PAD_X = 18;   // horizontal padding inside the box
const EFFECT_PAD_Y = 10;   // vertical padding inside the box
const effectTextW  = Math.ceil(this.measureText(EFFECT_TXT, EFFECT_FONT));
const effectRectW  = Math.max(80, effectTextW + 2 * EFFECT_PAD_X); // min width 80px
const effectRectH  = 24 + 2 * EFFECT_PAD_Y;                        // 24px font height approx

const contentRight = Math.max(measuredMaxX, LEFT + ROOT_LEN_MIN) + RIGHT_UI_PAD;
const SEPARATOR_X  = contentRight + 20;               // small gap beyond content
const effectCx     = SEPARATOR_X + EFFECT_PAD + effectRectW / 2;

// If content extends left of 0, we may shift the viewBox left:
const contentLeft  = Math.min(measuredMinX, 60);
const viewMinX     = Math.floor(Math.min(0, contentLeft - LEFT_PAD));

const logicalW     = Math.max(this.BASE_W, Math.ceil((effectCx + effectRectW / 2 + CHROME_PAD) - viewMinX));
const rightLimit   = SEPARATOR_X - SEP_GAP;


    // ---- Apply viewBox + zoom fit (both width & height) ----
    const hostEl = this.host.nativeElement;
    const hostW = hostEl.clientWidth  || logicalW;
    const hostH = hostEl.clientHeight || logicalH;
    const fitScaleW = hostW / logicalW;
    const fitScaleH = hostH / logicalH;
    const fitScale  = Math.min(fitScaleW, fitScaleH);
    const appliedScale = Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, this.zoom)) * fitScale;
    hostEl.style.overflow = appliedScale > fitScale ? 'auto' : 'hidden';

    this.rootG!.selectAll('*').remove();
    this.measurer = undefined;
    this.svg!
      .attr('viewBox', `${viewMinX} 0 ${logicalW} ${logicalH}`)
      .attr('width',  Math.round(logicalW * appliedScale))
      .attr('height', Math.round(logicalH * appliedScale));

    // ---- Spine & right chrome ----
    const spine = this.rootG!.append('g');
    spine.append('line')
      .attr('x1', 60).attr('y1', spineY)
      .attr('x2', logicalW - 60).attr('y2', spineY)
      .attr('stroke', '#41007f').attr('stroke-width', 5);

    // (Vertical separator disabled by request)
    // Separator bar (kept)
this.rootG!.append('line')
  .attr('x1', SEPARATOR_X).attr('y1', 0)
  .attr('x2', SEPARATOR_X).attr('y2', 0) // (you had the vertical line visually disabled)
  .attr('stroke', '#555').attr('stroke-width', 2);

// --- EFFECT: rounded rectangle that grows with text ---
const effectG = this.rootG!.append('g').style('cursor', 'pointer');

// rounded box
effectG.append('rect')
  .attr('x', effectCx - effectRectW / 2)
  .attr('y', spineY - effectRectH / 2)
  .attr('width', effectRectW)
  .attr('height', effectRectH)
  .attr('rx', 12).attr('ry', 12)
  .attr('fill', '#fff')
  .attr('stroke', '#111').attr('stroke-width', 2);

// center the text inside
effectG.append('text')
  .attr('x', effectCx)
  .attr('y', spineY)
  .attr('text-anchor', 'middle')
  .attr('dominant-baseline', 'middle')
  .style('font-weight', 600)
  .style('font-size', '24px')
  .text(EFFECT_TXT);

// click handler (unchanged behavior)
effectG.on('click', (event: MouseEvent) => {
  if (!this.svg) return;
  const hostRect = this.host.nativeElement.getBoundingClientRect();
  const clientX = event.clientX;
  const clientY = event.clientY;
  this.effectClick.emit({
    clientX,
    clientY,
    containerX: clientX - hostRect.left,
    containerY: clientY - hostRect.top,
  });
  this.postClickRefresh(); // << add this
});


    // Arrow head at very right
    spine.append('path')
      .attr('d', `M ${logicalW - 60} ${spineY} l -14 -6 l 0 12 z`)
      .attr('fill', '#111');

    // ---- Render roots using the SAME baseXs we measured with ----
    const childrenOfFn = childrenOf;
    const renderRoot = (root: BoneEx, above: boolean, baseX: number) => {
      const baseY = spineY;
      const rad = (above ? -ANGLE_DEG : ANGLE_DEG) * Math.PI / 180;
      const sinR = Math.abs(Math.sin(rad));
      const dirY: -1|1 = above ? -1 : 1;

      const branch = this.rootG!.append('g');
      const boxes: Array<{x1:number;y1:number;x2:number;y2:number}> = [];

      // Prepass: compute child t along the branch based on vertical needs
      const kids = childrenOfFn(root.id).sort((a, b) => a.label.localeCompare(b.label));
      const hookAngle = (above ? -SUB_ANGLE_DEG : SUB_ANGLE_DEG) * Math.PI / 180;
      const sinHook = Math.abs(Math.sin(hookAngle));

      const tAt: number[] = [];
      let tCum = 0;
      let prevReachY = 0;
      let maxT = 0;

      for (let i = 0; i < kids.length; i++) {
        const dir = this.CHILD_DIR === 0 ? (i % 2 === 0 ? -1 : +1) : this.CHILD_DIR;

        const wantY = CHILD_GAP_Y_BASE + (i === 0 ? CHILD_GAP_Y_FIRST : 0) + prevReachY;
        const stepT = Math.max(CHILD_STEP_T_MIN, wantY / (sinR || 1e-6));
        tCum += stepT;

        const cx = baseX + tCum * Math.cos(rad);

        const labelW = this.measureText(kids[i].label ?? '', LABEL_FONT);
        const infoW  = kids[i].info ? this.measureText(kids[i].info!, INFO_FONT) : 0;
        const minForText = Math.max(CHILD_TICK_MIN, Math.min(CHILD_TICK_MAX, Math.max(labelW, infoW) + 2 * LABEL_PAD_X));

        const gkids = childrenOfFn(kids[i].id);
        const subAttach = Math.max(SUB_STEP_MIN * SUB_SPACING_SCALE + SUB_EXTRA_GAP, SUB_ATTACH_MIN);
        const minForGKids = gkids.length ? (gkids.length + 1) * subAttach : 0;

        let tickLenEst = Math.max(minForText, minForGKids);
        if (dir > 0) {
          const maxLen = Math.max(12, rightLimit - cx);
          tickLenEst = Math.min(tickLenEst, maxLen);
        }

        let reachY = 0;
        if (gkids.length) {
          const subStep = Math.max(SUB_STEP_MIN, Math.min(SUB_STEP_MAX, tickLenEst / Math.max(1, gkids.length + 1)));
          let stemLen = HOOK_STEM_MAX;
          if (dir > 0) {
            const sxLongest = cx + dir * (subStep * gkids.length);
            const room = Math.max(10, rightLimit - sxLongest);
            stemLen = Math.min(stemLen, Math.max(10, room - HOOK_CAP_LEN - 4));
          }
          reachY = Math.max(0, stemLen * sinHook) + 6;
        }

        tAt[i] = tCum;
        maxT = Math.max(maxT, tCum);
        prevReachY = reachY;
      }

      const ROOT_LEN = Math.max(ROOT_LEN_MIN, maxT + 24);
      const rx2 = baseX + ROOT_LEN * Math.cos(rad);
      const ry2 = baseY + ROOT_LEN * Math.sin(rad);

      // main branch
      branch.append('line')
        .attr('x1', baseX).attr('y1', baseY)
        .attr('x2', rx2).attr('y2', ry2)
        .attr('stroke', '#00a7e1')
        .attr('stroke-width', 5);

      // category label (clickable / selectable decoration)
      const cat = branch.append('text')
        .attr('x', rx2 - 140)
        .attr('y', ry2 + (above ? -8 : 20))
        .attr('text-anchor', 'start')
        .style('font-weight', 700)
        .style('font-size', '30px')
        .text(root.label);
      this.decorateLabel(cat as any, root);

      // Render children
      kids.forEach((c, idx) => {
        const t = tAt[idx];
        const cx = baseX + t * Math.cos(rad);
        const cy = baseY + t * Math.sin(rad);
        const dir = this.CHILD_DIR === 0 ? (idx % 2 === 0 ? -1 : +1) : this.CHILD_DIR;

        // final tick length
        const labelW = this.measureText(c.label ?? '', LABEL_FONT);
        const infoW  = c.info ? this.measureText(c.info!, INFO_FONT) : 0;
        const minForText = Math.max(CHILD_TICK_MIN, Math.min(CHILD_TICK_MAX, Math.max(labelW, infoW) + 2 * LABEL_PAD_X));
        const gkids = childrenOfFn(c.id);
        const minForGKids = gkids.length ? (gkids.length + 1) * Math.max(SUB_STEP_MIN, SUB_ATTACH_MIN) : 0;

        let tickLen = Math.max(minForText, minForGKids);
        if (dir > 0) {
          const maxLen = Math.max(12, rightLimit - cx);
          tickLen = Math.min(tickLen, maxLen);
        }
        tickLen = Math.max(24, Math.min(CHILD_TICK_MAX, tickLen));

        const x1 = cx, y1 = cy;
        const x2 = cx + dir * tickLen, y2 = cy;

        // child tick
        branch.append('line')
          .attr('x1', x1).attr('y1', y1)
          .attr('x2', x2).attr('y2', y2)
          .attr('stroke', '#00a7e1')
          .attr('stroke-width', 1.6);

        // text widths
        const maxTextWidth = Math.max(12, tickLen - 2 * LABEL_PAD_X);

        // label above tick (collision managed)
        const labelAnchor = dir > 0 ? 'end' : 'start';
        const labelX = x2 + (dir > 0 ? -LABEL_PAD_X : LABEL_PAD_X);
        const rawLabelY = y2 - (LABEL_PAD_Y + 6);

        const lbl = branch.append('text')
          .attr('x', labelX)
          .attr('text-anchor', labelAnchor)
          .style('font', LABEL_FONT);

        const childLines = this.wrapTextWithLines(lbl as any, c.label || '', maxTextWidth, 14);
        const childH = Math.max(14, childLines * 14);

        const placedLabelY = this.placeBoxDirectional(
          Math.min(labelX, labelX - maxTextWidth),
          rawLabelY - (childH - 14),
          maxTextWidth, childH,
          boxes, dirY, 6, {min:20, max:logicalH-20}
        );
        lbl.attr('y', placedLabelY);
        this.decorateLabel(lbl as any, c);

        // info (optional)
        if (c.info) {
          const infoAnchor = dir > 0 ? 'end' : 'start';
          const infoX = x2 + (dir > 0 ? -LABEL_PAD_X : LABEL_PAD_X);
          const rawInfoY = y2 + (INFO_PAD_Y + 6);

          const infoEl = branch.append('text')
            .attr('x', infoX)
            .attr('text-anchor', infoAnchor)
            .style('font', INFO_FONT)
            .style('fill', '#8c6d1f')
            .style('letter-spacing', '.2px');

          const infoLines = this.wrapTextWithLines(infoEl as any, c.info!, maxTextWidth, 13);
          const infoH = Math.max(13, infoLines * 13);

          const placedInfoY = this.placeBoxDirectional(
            Math.min(infoX, infoX - maxTextWidth),
            rawInfoY,
            maxTextWidth, infoH,
            boxes, dirY, 6, {min:20, max:logicalH-20}
          );
          infoEl.attr('y', placedInfoY);
          this.decorateLabel(infoEl as any, c);
        }

        // grandchildren hooks
        if (gkids.length) {
          const subStep = Math.max(SUB_STEP_MIN, Math.min(SUB_STEP_MAX, tickLen / Math.max(1, gkids.length + 1)));
          const denom = Math.max(1, gkids.length - 1);
          const stemAt = (i:number) => {
            const tRel = (dir > 0) ? ((gkids.length - 1 - i) / denom) : (i / denom);
            return HOOK_STEM_MIN + tRel * (HOOK_STEM_MAX - HOOK_STEM_MIN);
          };
          const hookAng = hookAngle;

          gkids.forEach((gc, gidx) => {
            const s = (gidx + 1) * subStep;
            const sx = x1 + dir * s;
            const sy = y1;

            let stemLen = stemAt(gidx);
            if (dir > 0) {
              const room = Math.max(10, rightLimit - sx);
              stemLen = Math.min(stemLen, Math.max(10, room - HOOK_CAP_LEN - 4));
            }

            const ex = sx + Math.cos(hookAng) * stemLen;
            const ey = sy + Math.sin(hookAng) * stemLen;

            // stem
            branch.append('line')
              .attr('x1', sx).attr('y1', sy)
              .attr('x2', ex).attr('y2', ey)
              .attr('stroke', '#00a7e1')
              .attr('stroke-width', 2);

            // cap
            let capLen = HOOK_CAP_LEN;
            if (dir > 0) capLen = Math.min(capLen, Math.max(6, rightLimit - ex));
            const capX2 = ex + dir * capLen;

            branch.append('line')
              .attr('x1', ex).attr('y1', ey)
              .attr('x2', capX2).attr('y2', ey)
              .attr('stroke', '#00a7e1')
              .attr('stroke-width', 2);

            // label beyond cap
            const labelAnchor2 = dir > 0 ? 'start' : 'end';
            const baseLx = capX2 + (dir > 0 ? GRAND_LABEL_PAD : -GRAND_LABEL_PAD);
            const roomRight = (dir > 0) ? Math.max(12, rightLimit - baseLx) : 260;
            const wrapWidth = Math.min(260, roomRight);

            const subLbl = branch.append('text')
              .attr('x', baseLx)
              .attr('text-anchor', labelAnchor2)
              .style('font', GRAND_LABEL_FONT);

            if (wrapWidth < 90) subLbl.style('font-size', '11px');
            if (wrapWidth < 70) subLbl.style('font-size', '10px');

            const lines = this.wrapTextWithLines(subLbl as any, gc.label || '', wrapWidth, GRAND_LINE_H);
            const lblH = Math.max(GRAND_LINE_H, lines * GRAND_LINE_H);
            const rawLblY = ey + (hookAng < 0 ? -4 : GRAND_LINE_H - 2);
            const placedLblY = this.placeBoxDirectional(
              Math.min(baseLx, baseLx - wrapWidth),
              rawLblY - (hookAng < 0 ? lblH - 2 : 0),
              wrapWidth, lblH,
              boxes, dirY, 6, {min:20, max:logicalH-20}
            );
            subLbl.attr('y', placedLblY);
            this.decorateLabel(subLbl as any, gc);

            if (gc.info) {
              const infoEl = branch.append('text')
                .attr('x', baseLx)
                .attr('text-anchor', labelAnchor2)
                .style('font', GRAND_INFO_FONT)
                .style('fill', '#8c6d1f');

              const infoLines = this.wrapTextWithLines(infoEl as any, gc.info, wrapWidth, GRAND_LINE_H - 1);
              const infoH = Math.max(GRAND_LINE_H - 1, infoLines * (GRAND_LINE_H - 1));
              const infoStartY = placedLblY + (hookAng < 0 ? -2 : lblH + 2);

              const placedInfoY = this.placeBoxDirectional(
                Math.min(baseLx, baseLx - wrapWidth),
                infoStartY, wrapWidth, infoH,
                boxes, dirY, 4, {min:20, max:logicalH-20}
              );
              infoEl.attr('y', placedInfoY);
              this.decorateLabel(infoEl as any, gc);
            }
          });
        }
      });
    };

    // Render using same baseXs as measure pass
    for (let k = 0; k < columns; k++) {
      const baseX = baseXs[k];
      const topRoot = tops[k];
      if (topRoot) renderRoot(topRoot, /*above*/ true, baseX);
      const bottomRoot = bottoms[k];
      if (bottomRoot) renderRoot(bottomRoot, /*above*/ false, baseX);
    }

    // ---- If an editor is open, keep UI centered after any redraw (zoom/resize/data change) ----
    if (this.openBoneId) {
      const centerUi = this.getViewportCenterUi();
      this.boneClickUI.emit({ id: this.openBoneId, ...centerUi });
    }
    if (this.effectEditorOpen) {
      const c = this.getViewportCenterUi();
      this.effectClick.emit(c);
    }
  }

  /** Convert an SVG (viewBox) point to viewport/client and container-relative CSS pixels. */
  private svgToUi(x: number, y: number): { clientX: number; clientY: number; containerX: number; containerY: number } {
    const svgEl = this.svg!.node()!;
    const hostEl = this.host.nativeElement;
    const pt = (svgEl as any).createSVGPoint();
    pt.x = x; pt.y = y;

    // screenCTM maps SVG user units to CSS pixels in the viewport
    const ctm = (svgEl as any).getScreenCTM();
    const scr = pt.matrixTransform(ctm);

    // container-relative (inside .fb-host)
    const hostRect = hostEl.getBoundingClientRect();
    const containerX = scr.x - hostRect.left;
    const containerY = scr.y - hostRect.top;

    return { clientX: scr.x, clientY: scr.y, containerX, containerY };
  }

  /** Convert viewport CSS pixels → SVG (viewBox) units. */
  private uiToSvg(clientX: number, clientY: number): { x: number; y: number } {
    const svgEl = this.svg!.node()!;
    const pt = (svgEl as any).createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const inv = (svgEl as any).getScreenCTM().inverse();
    const p = pt.matrixTransform(inv);
    return { x: p.x, y: p.y };
  }

  /** Viewport center, in both client pixels and container-relative pixels. */
  private getViewportCenterUi(): {
    clientX: number; clientY: number; containerX: number; containerY: number
  } {
    const hostRect = this.host.nativeElement.getBoundingClientRect();
    const clientX = Math.round(window.innerWidth  / 2);
    const clientY = Math.round(window.innerHeight / 2);
    return {
      clientX,
      clientY,
      containerX: clientX - hostRect.left,
      containerY: clientY - hostRect.top,
    };
  }

  private decorateLabel(
    sel: d3.Selection<SVGTextElement, unknown, any, any>,
    bone: BoneEx
  ) {
    sel
      .attr('font-weight', bone.id === this.selectedId ? 800 : sel.style('font-weight') || 400)
      .attr('fill', bone.id === this.selectedId ? '#0a58ca' : '#222')
      .style('cursor', 'pointer')
      .on('click', (event: MouseEvent) => {
        if (!this.svg) return;

        // Keep emitting logical SVG coords for app logic
        const { x, y } = this.uiToSvg(event.clientX, event.clientY);
        this.boneClick.emit({ id: bone.id, x, y });

        // Remember this editor is open so we can re-center on redraw
        this.openBoneId = bone.id;

        // Emit a centered UI position so the parent can open an overlay there
        const centerUi = this.getViewportCenterUi();
        this.boneClickUI.emit({ id: bone.id, ...centerUi });
      });
  }
}
