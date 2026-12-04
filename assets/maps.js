// Map viewer for the Maps page. Layers are described in maps/layers.json,
// which scripts/build_maps.py writes from maps/layers.yml.
(function () {
  'use strict';

  var BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';
  var PLAIN_STYLE = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#DCE6E6' } }] };
  var AUSTRALIA = [[112.5, -44.2], [154.2, -9.5]];

  var layers = [];
  var leftLayer = null;      // layer on the main map
  var rightLayer = null;     // layer on the compare map
  var mapA = null;
  var mapB = null;
  var popup = null;
  var tiffs = {};            // opened data files, by layer id

  var el = function (id) { return document.getElementById(id); };

  function corners(layer) {
    var b = layer.bounds;    // west, south, east, north
    return [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]];
  }

  // Draw a layer on a map, under the place names.
  function showLayer(map, layer) {
    var source = map.getSource('overlay');
    if (source) {
      source.updateImage({ url: layer.image, coordinates: corners(layer) });
      return;
    }
    var firstLabel;
    map.getStyle().layers.forEach(function (styleLayer) {
      if (!firstLabel && styleLayer.type === 'symbol') { firstLabel = styleLayer.id; }
    });
    map.addSource('overlay', { type: 'image', url: layer.image, coordinates: corners(layer) });
    map.addLayer({
      id: 'overlay', type: 'raster', source: 'overlay',
      paint: { 'raster-opacity': el('opacity').value / 100, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 }
    }, firstLabel);
  }

  function formatValue(layer, value) {
    return value.toLocaleString('en-AU', { minimumFractionDigits: layer.decimals, maximumFractionDigits: layer.decimals });
  }

  function legendHtml(layer) {
    var units = layer.units ? ' <span class="units">' + layer.units + '</span>' : '';
    return '<div class="legend-item"><div class="legend-title">' + layer.title + units + '</div>' +
      '<div class="legend-ramp" style="background: linear-gradient(90deg, ' + layer.colours.join(', ') + ')"></div>' +
      '<div class="legend-ends"><span>' + formatValue(layer, layer.range[0]) + '</span><span>' + formatValue(layer, layer.range[1]) + '</span></div></div>';
  }

  function updatePanel() {
    el('about-title').textContent = leftLayer.title;
    el('about-text').textContent = leftLayer.about || '';
    el('about-cite').textContent = leftLayer.citation ? 'Cite as: ' + leftLayer.citation : '';
    var links = [];
    if (leftLayer.paper) { links.push('<a href="' + leftLayer.paper + '">Paper</a>'); }
    if (leftLayer.blog) { links.push('<a href="../' + leftLayer.blog + '">Blog post</a>'); }
    if (leftLayer.download) { links.push('<a href="' + leftLayer.data + '" download>Download GeoTIFF (1 km)</a>'); }
    el('about-links').innerHTML = links.join('');
    var comparing = el('compare-on').checked && rightLayer;
    el('legend').innerHTML = legendHtml(leftLayer) + (comparing ? legendHtml(rightLayer) : '');
    el('test-note').hidden = !(leftLayer.test || (comparing && rightLayer.test));
  }

  function chooseLayer(layer) {
    leftLayer = layer;
    showLayer(mapA, layer);
    if (popup) { popup.remove(); }
    updatePanel();
  }

  // Read the value of one cell from the layer's data file. Only that part of the file is fetched.
  function readValue(layer, lng, lat) {
    if (!tiffs[layer.id]) {
      tiffs[layer.id] = GeoTIFF.fromUrl(new URL(layer.data, window.location.href).href, { allowFullFile: true }).then(function (tiff) { return tiff.getImage(); });
    }
    return tiffs[layer.id].then(function (image) {
      var box = image.getBoundingBox();   // west, south, east, north
      var col = Math.floor((lng - box[0]) / (box[2] - box[0]) * image.getWidth());
      var row = Math.floor((box[3] - lat) / (box[3] - box[1]) * image.getHeight());
      if (col < 0 || row < 0 || col >= image.getWidth() || row >= image.getHeight()) { return null; }
      return image.readRasters({ window: [col, row, col + 1, row + 1] }).then(function (bands) {
        var value = bands[0][0];
        return (value === image.getGDALNoData() || isNaN(value)) ? null : value;
      });
    });
  }

  function onClick(event) {
    var layer = leftLayer;
    if (el('compare-on').checked && rightLayer && event.point.x > dividerX()) { layer = rightLayer; }
    var lng = event.lngLat.lng, lat = event.lngLat.lat;
    var where = Math.abs(lat).toFixed(2) + '° ' + (lat < 0 ? 'S' : 'N') + ', ' + Math.abs(lng).toFixed(2) + '° ' + (lng < 0 ? 'W' : 'E');
    if (popup) { popup.remove(); }
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: '260px' }).setLngLat(event.lngLat)
      .setHTML('<div class="value-pop"><strong>Reading…</strong><span>' + where + '</span></div>').addTo(mapA);
    var thisPopup = popup;
    readValue(layer, lng, lat).then(function (value) {
      var text = value === null ? 'No value here' : formatValue(layer, value) + (layer.units ? ' ' + layer.units : '');
      thisPopup.setHTML('<div class="value-pop"><strong>' + text + '</strong><span>' + layer.title + '</span><span>' + where + '</span></div>');
    }).catch(function (error) {
      console.error(error);
      thisPopup.setHTML('<div class="value-pop"><strong>Could not read the value</strong><span>' + where + '</span></div>');
    });
  }

  // ---- compare: a second map lies on top of the first and is clipped to the right of the divider
  function dividerX() { return el('map-stage').clientWidth * el('swipe-range').value / 100; }

  function placeDivider() {
    var percent = el('swipe-range').value;
    el('map-b').style.clipPath = 'inset(0 0 0 ' + percent + '%)';
    el('swipe').style.setProperty('--at', percent + '%');
  }

  function followMain() {
    mapB.jumpTo({ center: mapA.getCenter(), zoom: mapA.getZoom(), bearing: mapA.getBearing(), pitch: mapA.getPitch() });
  }

  function setCompare(on, style) {
    el('map-b').hidden = !on;
    el('swipe').hidden = !on;
    el('compare-layer').hidden = !on;
    el('compare-label').hidden = !on;
    if (on) {
      rightLayer = layers.filter(function (layer) { return layer.id === el('compare-layer').value; })[0];
      if (!mapB) {
        mapB = new maplibregl.Map({ container: 'map-b', style: style, interactive: false, attributionControl: false });
        mapB.on('load', function () { showLayer(mapB, rightLayer); followMain(); });
        mapA.on('move', followMain);
      } else {
        mapB.resize();
        showLayer(mapB, rightLayer);
        followMain();
      }
      placeDivider();
    }
    updatePanel();
  }

  function buildControls(style) {
    var list = el('layer-list');
    var select = el('compare-layer');
    var lastGroup = null;
    layers.forEach(function (layer, index) {
      if (layer.group && layer.group !== lastGroup) {
        var heading = document.createElement('div');
        heading.className = 'layer-group';
        heading.textContent = layer.group;
        list.appendChild(heading);
        lastGroup = layer.group;
      }
      var label = document.createElement('label');
      label.className = 'layer-option';
      var radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'layer';
      radio.value = layer.id;
      radio.checked = index === 0;
      radio.addEventListener('change', function () { chooseLayer(layer); });
      var text = document.createElement('span');
      text.innerHTML = '<strong>' + layer.title + '</strong>' + (layer.units ? '<small>' + layer.units + ' · 1 km</small>' : '<small>1 km</small>');
      label.appendChild(radio);
      label.appendChild(text);
      list.appendChild(label);
      var option = document.createElement('option');
      option.value = layer.id;
      option.textContent = layer.title;
      select.appendChild(option);
    });
    if (layers.length > 1) { select.selectedIndex = 1; }

    el('opacity').addEventListener('input', function () {
      var opacity = this.value / 100;
      if (mapA.getLayer('overlay')) { mapA.setPaintProperty('overlay', 'raster-opacity', opacity); }
      if (mapB && mapB.getLayer('overlay')) { mapB.setPaintProperty('overlay', 'raster-opacity', opacity); }
    });
    el('compare-on').addEventListener('change', function () { setCompare(this.checked, style); });
    select.addEventListener('change', function () { setCompare(true, style); });
    el('swipe-range').addEventListener('input', placeDivider);
  }

  function start(style) {
    mapA = new maplibregl.Map({ container: 'map', style: style, bounds: AUSTRALIA, fitBoundsOptions: { padding: 24 }, maxZoom: 9, minZoom: 2 });
    mapA.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapA.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    buildControls(style);
    mapA.on('load', function () {
      chooseLayer(layers[0]);
      mapA.on('click', onClick);
      mapA.getCanvas().style.cursor = 'crosshair';
    });
  }

  fetch('layers.json').then(function (response) { return response.json(); }).then(function (config) {
    layers = config.layers;
    if (!layers.length) {
      el('map-app').innerHTML = '<p>The maps are being prepared.</p>';
      return;
    }
    // Use the street basemap when it can be reached, otherwise a plain background.
    fetch(BASEMAP_STYLE).then(function (response) { return response.ok ? response.json() : PLAIN_STYLE; })
      .catch(function () { return PLAIN_STYLE; }).then(start);
  }).catch(function () {
    el('map-app').innerHTML = '<p>The maps could not be loaded.</p>';
  });
})();
