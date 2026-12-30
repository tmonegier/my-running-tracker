import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import * as L from 'leaflet';
import { accuracyColor } from '../core/format';
import { TrackPoint } from '../core/models';

/** Draws a route on OpenStreetMap. With no network the route still shows, without the background. */
@Component({
  selector: 'app-route-map',
  template: `
    <div #host class="map" role="img" [attr.aria-label]="label()"></div>
    @if (follow() && moved()) {
      <button type="button" (click)="recentre()">Recentre</button>
    }
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      isolation: isolate;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid var(--line);
    }
    .map {
      position: absolute;
      inset: 0;
    }
    button {
      position: absolute;
      right: 10px;
      top: 10px;
      z-index: 500;
      background: var(--surface);
      min-height: 44px;
    }
  `,
})
export class RouteMap {
  readonly points = input<readonly TrackPoint[]>([]);
  readonly position = input<{ lat: number; lng: number; accuracy: number } | null>(null);
  /** Live mode: keeps the current position in view. */
  readonly follow = input(false);
  readonly label = input('Map of the route');

  protected readonly moved = signal(false);
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly map = signal<L.Map | null>(null);

  private readonly route = L.layerGroup();
  private readonly solid = L.polyline([], { weight: 5, lineJoin: 'round' });
  private readonly dashed = L.polyline([], { weight: 4, dashArray: '2 9' });
  private readonly start = L.circleMarker([0, 0], { radius: 7, weight: 3, fillOpacity: 1 });
  private readonly end = L.circleMarker([0, 0], { radius: 7, weight: 3, fillOpacity: 1 });
  private readonly halo = L.circle([0, 0], { radius: 0, stroke: false, fillOpacity: 0.15 });

  private resize?: ResizeObserver;

  constructor() {
    afterNextRender(() => this.create());
    inject(DestroyRef).onDestroy(() => {
      this.resize?.disconnect();
      this.map()?.remove();
    });

    effect(() => {
      const map = this.map();
      if (map) this.drawRoute(map, this.points(), this.follow());
    });
    effect(() => {
      const map = this.map();
      const p = this.position();
      if (!map || !p) return;
      const color = accuracyColor(p.accuracy);
      this.halo.setLatLng(p).setRadius(p.accuracy).setStyle({ fillColor: color }).addTo(map);
      this.end.setLatLng(p).setStyle({ fillColor: color }).addTo(map).bringToFront();
      if (this.follow() && !this.moved()) this.centre(map, p);
    });
  }

  protected recentre(): void {
    this.moved.set(false);
  }

  private create(): void {
    const map = L.map(this.host().nativeElement, {
      center: [46.6, 2.4],
      zoom: 5,
      zoomControl: false,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    this.route.addTo(map);
    map.on('dragstart', () => this.moved.set(true));

    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--accent').trim() || '#c8391f';
    this.solid.setStyle({ color: accent });
    this.dashed.setStyle({ color: accent });
    this.start.setStyle({ color: accent, fillColor: '#ffffff' });
    this.end.setStyle({ color: '#ffffff', fillColor: accent });
    this.map.set(map);

    // The map takes the space the page leaves, so its size changes with the content.
    this.resize = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
      const p = this.position();
      if (!this.follow()) this.fit(map, this.points());
      else if (p && !this.moved()) this.centre(map, p);
    });
    this.resize.observe(this.host().nativeElement);
  }

  private drawRoute(map: L.Map, points: readonly TrackPoint[], follow: boolean): void {
    const lines: L.LatLngTuple[][] = [];
    const gaps: L.LatLngTuple[][] = [];
    points.forEach((p, i) => {
      const at: L.LatLngTuple = [p.lat, p.lng];
      if (i === 0 || p.brk || p.gap) {
        if (p.gap && i > 0) gaps.push([[points[i - 1].lat, points[i - 1].lng], at]);
        lines.push([at]);
      } else {
        lines[lines.length - 1].push(at);
      }
    });
    if (!points.length) return void this.route.clearLayers();
    this.solid.setLatLngs(lines).addTo(this.route);
    this.dashed.setLatLngs(gaps).addTo(this.route);
    this.start.setLatLng(points[0]).addTo(this.route);
    if (!follow) {
      this.end.setLatLng(points[points.length - 1]).addTo(this.route);
      this.fit(map, points);
    }
  }

  private fit(map: L.Map, points: readonly TrackPoint[]): void {
    if (!points.length) return;
    map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), {
      padding: [28, 28],
      maxZoom: 17,
      animate: false,
    });
  }

  private centre(map: L.Map, p: L.LatLngLiteral): void {
    map.setView(p, Math.max(map.getZoom(), 16), { animate: false });
  }
}
