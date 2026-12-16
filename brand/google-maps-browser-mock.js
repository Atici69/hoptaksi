/* Test-only Google Maps JS API mock. Activated only by tests/e2e.mjs before navigation. */
(function () {
  'use strict';
  function point(lat, lng) { return { lat: Number(lat), lng: Number(lng) }; }
  // Google Maps JS API exposes LatLng as a constructor; the test mock must match it.
  function LatLng(lat, lng) { this._lat = Number(lat); this._lng = Number(lng); }
  LatLng.prototype.lat = function () { return this._lat; };
  LatLng.prototype.lng = function () { return this._lng; };
  LatLng.prototype.toJSON = function () { return point(this._lat, this._lng); };
  function value(v, k) { return typeof v[k] === 'function' ? v[k]() : Number(v[k]); }
  function LatLngBounds(sw, ne) {
    this.south = 90; this.west = 180; this.north = -90; this.east = -180;
    if (sw) this.extend(sw); if (ne) this.extend(ne);
  }
  LatLngBounds.prototype.extend = function (p) {
    var q = point(value(p,'lat'), value(p,'lng'));
    this.south = Math.min(this.south,q.lat); this.west = Math.min(this.west,q.lng);
    this.north = Math.max(this.north,q.lat); this.east = Math.max(this.east,q.lng); return this;
  };
  LatLngBounds.prototype.isEmpty = function () { return this.north < this.south || this.east < this.west; };
  LatLngBounds.prototype.getNorthEast = function () { var p=point(this.north,this.east); return {lat:function(){return p.lat;},lng:function(){return p.lng;}}; };
  LatLngBounds.prototype.getSouthWest = function () { var p=point(this.south,this.west); return {lat:function(){return p.lat;},lng:function(){return p.lng;}}; };
  LatLngBounds.prototype.contains = function (p) { var q=point(value(p,'lat'),value(p,'lng')); return q.lat>=this.south&&q.lat<=this.north&&q.lng>=this.west&&q.lng<=this.east; };
  LatLngBounds.prototype.getCenter = function () { return point((this.south+this.north)/2,(this.west+this.east)/2); };
  function EventTarget() { this.__listeners = {}; }
  function addListener(target, name, fn) {
    target.__listeners = target.__listeners || {};
    (target.__listeners[name] ||= []).push(fn);
    return { remove: function () { target.__listeners[name]=(target.__listeners[name]||[]).filter(function(x){return x!==fn;}); } };
  }
  function trigger(target, name) { (target.__listeners && target.__listeners[name] || []).slice().forEach(function(fn){try{fn.call(target);}catch(e){console.error(e);}}); }
  function Map(el, opts) {
    EventTarget.call(this); this.center=point(opts.center.lat,opts.center.lng); this.zoom=opts.zoom||10;
    this.div=el; el.innerHTML='';
    this.root=document.createElement('div'); this.root.className='gm-style';
    this.root.style.cssText='position:absolute;inset:0;overflow:hidden;background:#e9eef3';
    var canvas=document.createElement('canvas'); canvas.width=Math.max(1,el.clientWidth||390); canvas.height=Math.max(1,el.clientHeight||600);
    canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%'; this.root.appendChild(canvas);
    this.pane=document.createElement('div'); this.pane.style.cssText='position:absolute;inset:0;pointer-events:none'; this.root.appendChild(this.pane);
    el.style.position=el.style.position||'relative'; el.appendChild(this.root);
    this.bounds=new LatLngBounds(point(this.center.lat-.04,this.center.lng-.05),point(this.center.lat+.04,this.center.lng+.05));
  }
  Map.prototype=Object.create(EventTarget.prototype);
  Map.prototype.setCenter=function(p){this.center=point(value(p,'lat'),value(p,'lng'));this._idle();};
  Map.prototype.getCenter=function(){var p=this.center;return {lat:function(){return p.lat;},lng:function(){return p.lng;}};};
  Map.prototype.setZoom=function(z){this.zoom=Number(z)||this.zoom;this._idle();};
  Map.prototype.getZoom=function(){return this.zoom;};
  Map.prototype.panTo=function(p){this.setCenter(p);};
  Map.prototype.panBy=function(){this._idle();};
  Map.prototype.fitBounds=function(b){if(b&&b.getCenter){this.center=b.getCenter();this.bounds=b;}this.zoom=14;this._idle();};
  Map.prototype.getBounds=function(){return this.bounds;};
  Map.prototype._idle=function(){var self=this;setTimeout(function(){trigger(self,'idle');},0);};
  function OverlayView(){this.map=null;}
  OverlayView.prototype.setMap=function(map){if(this.map&&this.onRemove)this.onRemove();this.map=map;if(map){if(this.onAdd)this.onAdd();if(this.draw)this.draw();}};
  OverlayView.prototype.getPanes=function(){return this.map?{overlayMouseTarget:this.map.pane}:null;};
  OverlayView.prototype.getProjection=function(){var self=this;if(!this.map)return null;return {
    fromLatLngToDivPixel:function(p){var q=point(value(p,'lat'),value(p,'lng')),c=self.map.center;return {x:195+(q.lng-c.lng)*8000,y:300-(q.lat-c.lat)*8000};},
    fromContainerPixelToLatLng:function(p){var c=self.map.center;return point(c.lat-((p.y-300)/8000),c.lng+((p.x-195)/8000));}
  };};
  function Polyline(opts){this.map=opts.map;this.path=opts.path||[];}
  Polyline.prototype.setMap=function(map){this.map=map;};
  window.google={maps:{
    Map:Map,OverlayView:OverlayView,Polyline:Polyline,LatLng:LatLng,LatLngBounds:LatLngBounds,
    Point:function(x,y){this.x=x;this.y=y;},
    event:{addListener:addListener,removeListener:function(h){if(h&&h.remove)h.remove();},trigger:trigger},
    importLibrary:async function(name){
      if(name==='maps') return {Map:Map,OverlayView:OverlayView,Polyline:Polyline};
      if(name==='core') return {LatLng:LatLng,LatLngBounds:LatLngBounds,Point:window.google.maps.Point};
      if(name==='routes') return {Route:{computeRoutes:async function(req){
        var pts=[req.origin].concat((req.intermediates||[]).map(function(x){return x.location;}),[req.destination]);
        return {routes:[{path:pts.map(function(p){return point(p.lat,p.lng);}),distanceMeters:5200,durationMillis:720000}]};
      }}};
      return {};
    }
  }};
  if(typeof window.heroGoogleMapsReady==='function') window.heroGoogleMapsReady();
})();