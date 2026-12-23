import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MoneyPipe } from './money.pipe';

export interface Bar {
  key: string;
  label: string;
  icon?: string | null;
  value: number;
  pct: number;
  link?: Record<string, string>;
  selected: boolean;
  /** Fila informativa: no se puede tocar. */
  fixed?: boolean;
}

/** Lista de barras con tilde: tocar una fila la suma o la saca; la flecha abre sus movimientos. */
@Component({
  selector: 'app-bar-list',
  imports: [RouterLink, MoneyPipe, MatButtonModule, MatIconModule],
  template: `
    <div class="list-head">
      <span class="section-title">{{ title() }}</span>
      @if (action()) { <button mat-button type="button" (click)="actionClick.emit()">{{ action() }}</button> }
    </div>
    <div class="bars">
      @for (b of rows(); track b.key) {
        <div class="bar" [class.off]="!b.selected">
          <button type="button" class="bar-main" [disabled]="b.fixed" [attr.aria-pressed]="b.selected" (click)="toggled.emit(b)">
            <span class="bar-head">
              <mat-icon class="check">{{ b.selected ? 'check_circle' : 'radio_button_unchecked' }}</mat-icon>
              @if (b.icon) { <mat-icon class="muted">{{ b.icon }}</mat-icon> }
              <span class="bar-label">{{ b.label }}</span>
              <span class="amount">{{ b.value | money: 'ARS' }}</span>
              <span class="pct muted">{{ b.selected ? b.pct + '%' : '—' }}</span>
            </span>
            <span class="track"><span class="fill" [class.income]="income()" [style.width.%]="b.pct"></span></span>
          </button>
          @if (b.link) {
            <a mat-icon-button class="go" routerLink="/movimientos" [queryParams]="b.link" [attr.aria-label]="'Ver movimientos de ' + b.label">
              <mat-icon>chevron_right</mat-icon>
            </a>
          }
        </div>
      }
    </div>
  `,
  styles: `
    .list-head { display: flex; align-items: center; justify-content: space-between; min-height: 40px; margin-top: 8px; }
    .list-head .section-title { margin: 0; }
    .bars { display: flex; flex-direction: column; gap: 4px; }
    .bar { display: flex; align-items: center; }
    .bar-main { flex: 1; min-width: 0; padding: 6px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .bar-main:disabled { cursor: default; }
    .bar .check { color: var(--mat-sys-primary); }
    .bar.off .check, .bar.off .bar-label, .bar.off .amount { color: var(--mat-sys-outline); }
    .bar.off .amount { text-decoration: line-through; }
    .go { flex: none; margin-right: -12px; color: var(--mat-sys-on-surface-variant); }
    .bar-head { display: flex; align-items: center; gap: 8px; }
    .bar-head mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .bar-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .amount { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .pct { width: 40px; text-align: right; font: var(--mat-sys-body-small); }
    .track { display: block; height: 8px; border-radius: 4px; background: var(--mat-sys-surface-container-high); margin-top: 4px; overflow: hidden; }
    .fill { display: block; height: 100%; border-radius: 4px; background: var(--mat-sys-primary); }
    .fill.income { background: #1b873f; }
  `,
})
export class BarList {
  readonly title = input.required<string>();
  readonly rows = input.required<Bar[]>();
  readonly action = input<string>();
  readonly income = input(false);
  readonly toggled = output<Bar>();
  readonly actionClick = output<void>();
}
