/* HeroTaksi Google Maps adapter: keeps the small Leaflet-shaped app interface while rendering
   every map, marker and route with Google Maps JavaScript API. No OSM/Leaflet fallback. */
(function () {
  'use strict';
  var ready = false, queued = [];
  function ll(v) {
    if (Array.isArray(v)) return { lat: Number(v[0]), lng: Number(v[1]) };
    if (v && typeof v.lat === 'function') return { lat: v.lat(), lng: v.lng() };
    return { lat: Number(v && v.lat), lng: Number(v && (v.lng != null ? v.lng : v.lon)) };
  }
  function boundsFrom(items) {
    var b = new google.maps.LatLngBounds();
    (items || []).forEach(function (p) { var q = ll(p); if (Number.isFinite(q.lat) && Number.isFinite(q.lng)) b.extend(q); });
    return b;
  }
  function HtmlOverlay(map, position, icon, opts) {
    this.position = ll(position); this.icon = icon || {}; this.opts = opts || {}; this.opacity = this.opts.opacity == null ? 1 : this.opts.opacity;
    this.overlay = new google.maps.OverlayView();
    var self = this;
    this.overlay.onAdd = function () {
      self.node = document.createElement('div');
      self.node.className = 'hero-google-marker';
      var anchor = (self.icon && self.icon.iconAnchor) || null;
      var size = (self.icon && self.icon.iconSize) || null;
      var tx = '-50%', ty = '-100%';
      if (Array.isArray(anchor) && Array.isArray(size) && Number(size[0]) > 0 && Number(size[1]) > 0) {
        tx = (-(Number(anchor[0]) / Number(size[0])) * 100) + '%';
        ty = (-(Number(anchor[1]) / Number(size[1])) * 100) + '%';
      } else if (Array.isArray(anchor) && anchor.length === 2) {
        tx = -Number(anchor[0]) + 'px'; ty = -Number(anchor[1]) + 'px';
      }
      self.node.style.cssText = 'position:absolute;white-space:nowrap;transform:translate(' + tx + ',' + ty + ');pointer-events:auto;will-change:transform;opacity:' + self.opacity + ';z-index:' + Number(self.opts.zIndexOffset || 1) + ';';
      self.node.innerHTML = self.icon.html || '';
      if (self.opts.title) self.node.title = String(self.opts.title);
      var panes = self.overlay.getPanes();
      panes.overlayMouseTarget.appendChild(self.node);
    };
    this.overlay.draw = function () {
      if (!self.node) return;
      var projection = self.overlay.getProjection();
      if (!projection) return;
      var px = projection.fromLatLngToDivPixel(new google.maps.LatLng(self.position.lat, self.position.lng));
      if (px) self.node.style.left = px.x + 'px', self.node.style.top = px.y + 'px';
    };
    this.overlay.onRemove = function () { if (self.node && self.node.parentNode) self.node.parentNode.removeChild(self.node); self.node = null; };
    this.overlay.setMap(map);
  }
  HtmlOverlay.prototype.setPosition = function (p) { this.position = ll(p); this.overlay.draw(); };
  HtmlOverlay.prototype.setLatLng = HtmlOverlay.prototype.setPosition;
  HtmlOverlay.prototype.setOpacity = function (v) { this.opacity = Number(v); if (this.node) this.node.style.opacity = String(this.opacity); };
  HtmlOverlay.prototype.bindTooltip = function (s) { if (this.node) this.node.title = String(s || ''); else this.opts.title = String(s || ''); return this; };
  HtmlOverlay.prototype.setZIndex = function (z) { if (this.node) this.node.style.zIndex = String(z); else this.opts.zIndex = z; };
  HtmlOverlay.prototype.addTo = function (map) { return this; };
  HtmlOverlay.prototype.remove = function () { this.overlay.setMap(null); };
  function GoogleLine(map, points, style) {
    this.path = (points || []).map(ll);
    this.line = new google.maps.Polyline({
      map: map, path: this.path, geodesic: true, clickable: false,
      strokeColor: style.color || '#FFD21F', strokeOpacity: style.opacity == null ? 1 : style.opacity,
      strokeWeight: style.weight || 4, zIndex: 5
    });
  }
  GoogleLine.prototype.addTo = function () { return this; };
  GoogleLine.prototype.getBounds = function () { return boundsFrom(this.path); };
  GoogleLine.prototype.remove = function () { this.line.setMap(null); };
  function GoogleMap(el, opts) {
    this.container = typeof el === 'string' ? document.getElementById(el) : el;
    this.layers = new Set(); this.events = []; this._center = { lat: 41.03, lng: 28.98 };
    this.gmap = new google.maps.Map(this.container, {
      center: this._center, zoom: 10, mapTypeId: 'roadmap',
      disableDefaultUI: true, clickableIcons: false, gestureHandling: 'greedy',
      keyboardShortcuts: true, fullscreenControl: false, streetViewControl: false,
      mapTypeControl: false, rotateControl: false, scaleControl: false,
      zoomControl: false, clickableIcons: false, backgroundColor: '#EAF0F7',
      styles: [
        { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
        { featureType: 'transit', elementType: 'labels', stylers: [{ visibility: 'simplified' }] }
      ]
    });
    this.attributionControl = { setPrefix: function () {} };
    this._projection = new google.maps.OverlayView();
    this._projection.onAdd = function () {};
    this._projection.draw = function () {};
    this._projection.onRemove = function () {};
    this._projection.setMap(this.gmap);
  }
  GoogleMap.prototype.setView = function (p, z) { this._center = ll(p); this.gmap.setCenter(this._center); if (z != null) this.gmap.setZoom(z); return this; };
  GoogleMap.prototype.setZoom = function (z) { this.gmap.setZoom(z); return this; };
  GoogleMap.prototype.getZoom = function () { return this.gmap.getZoom() || 0; };
  GoogleMap.prototype.getCenter = function () { var c = null; try { c = this.gmap.getCenter(); } catch (e) {} return c ? ll(c) : { lat: this._center.lat, lng: this._center.lng }; };
  GoogleMap.prototype.getContainer = function () { return this.container; };
  GoogleMap.prototype.getSize = function () { return { x: this.container.clientWidth, y: this.container.clientHeight }; };
  GoogleMap.prototype.invalidateSize = function () { google.maps.event.trigger(this.gmap, 'resize'); return this; };
  GoogleMap.prototype.panTo = function (p) { this._center = ll(p); this.gmap.panTo(this._center); return this; };
  GoogleMap.prototype.panBy = function (p) { this.gmap.panBy(Number(p[0]) || 0, Number(p[1]) || 0); return this; };
  GoogleMap.prototype.fitBounds = function (value, opts) {
    var b = value && typeof value.getNorthEast === 'function' ? value : boundsFrom(value);
    var padding = 24;
    if (opts && opts.paddingTopLeft && opts.paddingBottomRight) {
      padding = { top: opts.paddingTopLeft[1], left: opts.paddingTopLeft[0], bottom: opts.paddingBottomRight[1], right: opts.paddingBottomRight[0] };
    } else if (opts && opts.padding) padding = opts.padding[0] || opts.padding;
    if (!b.isEmpty()) this.gmap.fitBounds(b, padding);
    return this;
  };
  GoogleMap.prototype.removeLayer = function (layer) { if (layer && layer.remove) layer.remove(); this.layers.delete(layer); return this; };
  GoogleMap.prototype.addLayer = function (layer) { if (layer && layer.addTo) layer.addTo(this); this.layers.add(layer); return this; };
  GoogleMap.prototype.on = function (name, fn) {
    var self = this;
    name.split(/\s+/).forEach(function (eventName) {
      var googleName = eventName === 'moveend' ? 'idle' : eventName;
      var handle = google.maps.event.addListener(self.gmap, googleName, fn);
      self.events.push({ name: eventName, fn: fn, handle: handle });
    });
    return this;
  };
  GoogleMap.prototype.off = function (name, fn) {
    var names = name.split(/\s+/);
    this.events = this.events.filter(function (e) {
      if (names.indexOf(e.name) >= 0 && (!fn || e.fn === fn)) { google.maps.event.removeListener(e.handle); return false; }
      return true;
    });
    return this;
  };
  GoogleMap.prototype.containerPointToLatLng = function (p) {
    var projection = this._projection.getProjection();
    if (!projection) return this.getCenter();
    var point = projection.fromContainerPixelToLatLng(new google.maps.Point(Number(p[0]) || 0, Number(p[1]) || 0));
    return ll(point);
  };
  GoogleMap.prototype.getBounds = function () {
    var b = this.gmap.getBounds();
    return { pad: function (factor) {
      if (!b) return { contains: function () { return true; } };
      var ne = b.getNorthEast(), sw = b.getSouthWest();
      var latPad = (ne.lat() - sw.lat()) * Math.abs(Number(factor) || 0);
      var lngPad = (ne.lng() - sw.lng()) * Math.abs(Number(factor) || 0);
      var expanded = new google.maps.LatLngBounds(
        { lat: sw.lat() + latPad, lng: sw.lng() + lngPad },
        { lat: ne.lat() - latPad, lng: ne.lng() - lngPad }
      );
      return { contains: function (p) { return expanded.contains(ll(p)); } };
    } };
  };
  GoogleMap.prototype.remove = function () {
    this.events.forEach(function (e) { google.maps.event.removeListener(e.handle); });
    this.events = [];
    this.layers.forEach(function (l) { if (l && l.remove) l.remove(); });
    this.layers.clear();
    this._projection.setMap(null);
    this.container.innerHTML = '';
  };
  function makeMap(el, opts) { return new GoogleMap(el, opts); }
  function marker(position, opts) {
    var o = opts || {}, m = new HtmlOverlay(null, position, o.icon, o);
    // Marker overlays are attached by addTo(map), after construction.
    m.overlay.setMap(null);
    m.addTo = function (map) { m.overlay.setMap(map.gmap); map.layers.add(m); return m; };
    return m;
  }
  function polyline(points, opts) {
    var o = opts || {}, line = null;
    var p = { addTo: function (map) { line = new GoogleLine(map.gmap, points, o); map.layers.add(p); p.getBounds = line.getBounds.bind(line); p.remove = line.remove.bind(line); return p; },
      getBounds: function () { return line ? line.getBounds() : boundsFrom(points); }, remove: function () { if (line) line.remove(); } };
    return p;
  }
  function divIcon(opts) { return opts || {}; }
  function latLng(lat, lng) { return { lat: Number(lat), lng: Number(lng) }; }
  function install() {
    if (ready || !window.google || !google.maps) return;
    ready = true;
    window.L = { map: makeMap, marker: marker, polyline: polyline, divIcon: divIcon, latLng: latLng };
    window.dispatchEvent(new Event('hero-google-ready'));
    queued.splice(0).forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
  }
  window.heroGoogleMapsReady = install;
  window.addEventListener('hero-google-error', function (e) {
    var msg = e.detail || 'Google Haritalar yüklenemedi.';
    document.querySelectorAll('#map,#lmap').forEach(function (el) {
      el.classList.add('nomap');
      var notice = document.createElement('div');
      notice.className = 'maperr';
      notice.textContent = 'Harita yüklenemedi. ' + msg;
      notice.setAttribute('role', 'alert');
      el.innerHTML = '';
      el.appendChild(notice);
    });
    console.error(msg);
  });
  window.gm_authFailure = function () {
    window.dispatchEvent(new CustomEvent('hero-google-error', { detail: 'Google Haritalar yetkilendirme hatası (anahtar, faturalandırma veya referrer). Ayarları kontrol edin.' }));
  };
  if (window.google && google.maps) install();
})();