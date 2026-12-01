(() => {
  const $ = (id) => document.getElementById(id);
  const state = { file: null, image: null, dataUrl: null, objectUrl: null, location: null, marker: null, markerInfo: null, map: null, mapType: 'hybrid', googleReady: false, tileLayer: null, labelLayer: null, transportLayer: null, toastTimer: null, renderTimer: null, generation: 0, locationGeneration: 0, searchAnchor: null, nominatimTimer: null, cancelNominatimDebounce: null, nominatimController: null, lastNominatimAt: 0, downloadVariant: 0, cameraStream: null, cameraFacing: 'environment', cameraWatchId: null, cameraLocation: null, cameraResolvedPlace: null, cameraLastResolvedPoint: null, cameraLastResolvedAt: 0, cameraClockTimer: null, cameraLocationMessage: '' };
  const postalCodeCache = new Map();
  const nominatimAddressCache = new Map();
  const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';
  const fields = { short: $('shortAddress'), full: $('fullAddress'), lat: $('latitude'), lon: $('longitude'), time: $('captureTime'), size: $('textSize'), card: $('showCard'), miniMap: $('showMiniMap'), exif: $('writeExif') };
  const imageryUrl = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  const streetMapUrl = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
  const terrainUrl = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}';
  const placeLabelsUrl = 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
  const transportLabelsUrl = 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}';

  function toast(message) {
    const node = $('toast'); node.textContent = message; node.classList.add('show'); clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => node.classList.remove('show'), 3200);
  }
  function setSearchStatus(message) { $('searchStatus').textContent = message; }
  function setWarning(message = '') { const node = $('locationWarning'); node.textContent = message; node.hidden = !message; }
  function currentPlace() {
    const lat = Number(fields.lat.value), lon = Number(fields.lon.value);
    return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? { lat, lon } : null;
  }
  function showMapFallback(message, showDemoLink = false) {
    const box = document.createElement('div'); box.className = 'map-fallback';
    const text = document.createElement('span'); text.textContent = message; box.append(text);
    if (showDemoLink) {
      const link = document.createElement('a');
      link.href = 'https://developers.google.com/maps/documentation/javascript/demo-key';
      link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = 'Get a free Google Maps Demo Key';
      box.append(link);
    }
    $('locationMap').replaceChildren(box);
  }
  function initMap() {
    const key = String(window.GOOGLE_MAPS_API_KEY || '').trim();
    if (!key) {
      showMapFallback('Get the free demo key, paste it into google-maps-config.js, and refresh. No billing account is needed.', true);
      setSearchStatus('Free demo key required · no billing needed for this prototype.');
      return;
    }
    window.initGeoTagGoogleMap = () => {
      state.map = new google.maps.Map($('locationMap'), {
        center: { lat: 23.1, lng: 79.9 }, zoom: 4, maxZoom: 22, mapTypeId: state.mapType,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
        zoomControl: true, gestureHandling: 'greedy', clickableIcons: true
      });
      state.googleReady = true;
      setMapType(state.mapType);
      state.markerInfo = new google.maps.InfoWindow({ disableAutoPan: true });
      state.map.addListener('click', (event) => {
        if (event.latLng) selectCoordinates(event.latLng.lat(), event.latLng.lng(), true, Boolean(event.placeId));
      });
      setSearchStatus('Google satellite imagery with place and road labels is ready');
      if (state.location) updateMarker(state.location.lat, state.location.lon, null);
    };
    const script = document.createElement('script');
    const url = new URL('https://maps.googleapis.com/maps/api/js');
    url.search = new URLSearchParams({ key, loading: 'async', callback: 'initGeoTagGoogleMap', language: 'en', region: 'IN', v: 'weekly' });
    script.src = url.toString(); script.async = true;
    script.onerror = () => {
      showMapFallback('Google Maps could not load. Check the demo key and refresh the page.', true);
      setSearchStatus('Google Maps could not load · check the demo key and internet connection.');
    };
    document.head.appendChild(script);
  }
  function setMapType(mapType) {
    const allowed = ['roadmap', 'satellite', 'terrain', 'hybrid'];
    state.mapType = allowed.includes(mapType) ? mapType : 'hybrid';
    if (state.map) state.map.setMapTypeId(state.mapType);
    const labels = { roadmap: 'NORMAL', satellite: 'SATELLITE', terrain: 'TERRAIN', hybrid: 'HYBRID' };
    const badge = $('mapStyleBadge'); if (badge) badge.textContent = 'GOOGLE ' + labels[state.mapType];
    document.querySelectorAll('#mapStyleControls [data-map-type]').forEach((button) => {
      const active = button.dataset.mapType === state.mapType;
      button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active));
    });
    updatePreview();
  }
  function updateMarker(lat, lon, zoom = 15) {
    if (!state.map) return;
    const point = { lat, lng: lon };
    if (!state.marker) {
      state.marker = new google.maps.Marker({ map: state.map, position: point, draggable: true });
      state.marker.addListener('dragend', (event) => {
        const p = event.latLng; if (p) selectCoordinates(p.lat(), p.lng(), true);
      });
    } else { state.marker.setPosition(point); state.marker.setMap(state.map); }
    if (zoom !== null) state.map.setZoom(Math.min(22, Math.max(state.map.getZoom() || 0, zoom)));
    state.map.panTo(point); syncMarkerLabel(); $('mapHint').classList.add('has-location');
  }
  function syncMarkerLabel() {
    if (!state.marker || !state.markerInfo || !state.map) return;
    const label = fields.short.value.trim() || 'Selected location';
    const content = document.createElement('span'); content.className = 'google-pin-label'; content.textContent = label;
    state.marker.setTitle(label); state.markerInfo.setContent(content);
    state.markerInfo.open({ map: state.map, anchor: state.marker, shouldFocus: false });
  }  function roundCoord(n) { return Number(n).toFixed(6); }
  function selectCoordinates(lat, lon, reverse = false, prioritizePoi = false) {
    lat = Number(lat); lon = Number(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { setWarning('Please enter valid coordinates (latitude −90 to 90, longitude −180 to 180).'); return; }
    const requestId = ++state.locationGeneration;
    cancelPostalLookup();
    setWarning(''); fields.lat.value = roundCoord(lat); fields.lon.value = roundCoord(lon); state.location = { lat, lon };
    if (reverse) { fields.short.value = 'Finding place…'; fields.full.value = 'Finding address…'; }
    updateMarker(lat, lon, 15); syncMarkerLabel(); updatePreview();
    if (reverse) reverseLookup(lat, lon, requestId, prioritizePoi);
  }
  function postalCodeFromProperties(properties) {
    const p = properties || {};
    const value = String(p.postcode || p.postalcode || p.postal_code || p.zip || p.zipcode || p.zip_code || '').trim();
    // This picker is configured for India. Never show a partial or foreign
    // postcode as an Indian PIN; India Post PINs contain exactly six digits.
    return /^\d{6}$/.test(value) ? value : '';
  }
  function partsFor(properties) {
    const p = properties || {};
    const unique = (items) => [...new Set(items.map((item) => String(item || '').trim()).filter(Boolean))];
    const country = p.country || (String(p.countrycode || p.country_code || '').toLowerCase() === 'in' ? 'India' : '');
    const name = p.name || p.housename || p.street || p.hamlet || p.village || p.locality || p.town || p.city || p.county || p.state || p.country || '';
    const locality = p.neighbourhood || p.neighborhood || p.suburb || p.hamlet || p.village || p.locality || p.town || p.city || '';
    const district = p.district || p.county || p.city || '';
    const region = p.state || p.region || '';
    const short = unique([name, region, country]).join(', ');
    const street = unique([p.housenumber || p.house_number, p.street]).join(' ');
    const postcode = postalCodeFromProperties(p);
    const full = unique([
      name && name !== street ? name : '', street,
      p.neighbourhood || p.neighborhood, p.suburb, p.hamlet, p.village, p.locality,
      p.town, p.city, p.county, p.district, p.state, postcode, country
    ]).join(', ');
    return { short: short || full || 'Selected location', full: full || short || '', postcode };
  }
  function distanceMeters(lat1, lon1, lat2, lon2) {
    const rad = (value) => value * Math.PI / 180;
    const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  function hasLocalAddress(p) {
    return !!(p && (p.name || p.housename || p.housenumber || p.house_number || p.street || p.neighbourhood || p.neighborhood || p.suburb || p.hamlet || p.village || p.locality || p.town || p.city || p.district || p.county));
  }
  function isNamedPoi(feature) {
    const p = feature?.properties || {};
    if (!p.name) return false;
    const key = String(p.osm_key || '').toLowerCase();
    const value = String(p.osm_value || '').toLowerCase();
    return ['amenity', 'shop', 'healthcare', 'office', 'tourism', 'leisure', 'craft', 'public_transport'].includes(key)
      || ['hospital', 'clinic', 'doctors', 'pharmacy', 'supermarket', 'restaurant', 'school', 'university', 'bank', 'hotel'].includes(value);
  }
  function featureDistance(feature, lat, lon) {
    const coords = feature?.geometry?.coordinates;
    return coords?.length >= 2 ? distanceMeters(lat, lon, Number(coords[1]), Number(coords[0])) : Infinity;
  }
  function nearestAddressFeature(features, lat, lon) {
    return (features || [])
      .filter((feature) => feature.geometry?.coordinates?.length >= 2 && hasLocalAddress(feature.properties))
      .sort((a, b) => featureDistance(a, lat, lon) - featureDistance(b, lat, lon))[0] || null;
  }
  function nearestNamedPoiFeature(features, lat, lon, maxDistance, taggedPoiResults = false) {
    return (features || [])
      .filter((feature) => feature.geometry?.coordinates?.length >= 2 && feature.properties?.name && (taggedPoiResults || isNamedPoi(feature)) && featureDistance(feature, lat, lon) <= maxDistance)
      .sort((a, b) => featureDistance(a, lat, lon) - featureDistance(b, lat, lon))[0] || null;
  }
  async function photonReverse(lat, lon, radius, poiOnly = false) {
    const url = new URL('https://photon.komoot.io/reverse');
    const params = new URLSearchParams({ lat: String(lat), lon: String(lon), lang: 'en', radius: String(radius), limit: '12' });
    if (poiOnly) for (const tag of ['amenity', 'shop', 'healthcare', 'office', 'tourism', 'leisure', 'craft', 'public_transport']) params.append('osm_tag', tag);
    url.search = params;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) return [];
    const data = await response.json();
    return data.features || [];
  }
  function cancelPostalLookup() {
    if (state.nominatimTimer) clearTimeout(state.nominatimTimer);
    state.nominatimTimer = null;
    if (state.cancelNominatimDebounce) state.cancelNominatimDebounce();
    state.cancelNominatimDebounce = null;
    if (state.nominatimController) state.nominatimController.abort();
    state.nominatimController = null;
  }
  function postalCacheKey(lat, lon) { return Number(lat).toFixed(4) + ',' + Number(lon).toFixed(4); }
  function nominatimPlaceFromData(data, lat, lon) {
    const a = data?.address || {};
    const displayName = String(data?.display_name || '').trim();
    if (!Object.keys(a).length && !displayName) return null;
    const unique = (items) => [...new Set(items.map((item) => String(item || '').trim()).filter(Boolean))];
    const poi = a.amenity || a.shop || a.office || a.building || a.house_name || '';
    const street = [a.house_number, a.road].filter(Boolean).join(' ');
    const displayNameHead = displayName.split(',')[0].trim();
    const name = poi || a.village || a.town || a.city || a.suburb || a.locality || a.road || displayNameHead || a.county || a.state || a.country || '';
    const region = a.state || a.region || '';
    const postcode = postalCodeFromProperties(a);
    const short = unique([name, region, a.country]).join(', ');
    const full = unique([poi, street, a.neighbourhood, a.suburb, a.village, a.town, a.city, a.county, a.district, a.state_district, a.state, postcode, a.country]).join(', ')
      || displayName || short;
    return { lat, lon, short: short || 'Selected location', full, postcode };
  }
  async function nominatimAddressLookup(lat, lon, requestId) {
    const key = postalCacheKey(lat, lon), cached = nominatimAddressCache.get(key);
    if (cached) return cached;
    const debounced = await new Promise((resolve) => {
      state.cancelNominatimDebounce = () => resolve(false);
      state.nominatimTimer = setTimeout(() => { state.nominatimTimer = null; state.cancelNominatimDebounce = null; resolve(true); }, 650);
    });
    if (!debounced || requestId !== state.locationGeneration) return null;
    const wait = Math.max(0, 1100 - (Date.now() - state.lastNominatimAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    if (requestId !== state.locationGeneration) return null;
    const controller = new AbortController(); state.nominatimController = controller; state.lastNominatimAt = Date.now();
    try {
      const url = new URL(NOMINATIM_REVERSE_URL);
      url.search = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lon), zoom: '18', addressdetails: '1', 'accept-language': 'en' });
      const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) return null;
      const data = await response.json();
      const place = nominatimPlaceFromData(data, lat, lon);
      const result = place ? { place, postcode: place.postcode } : null;
      if (result) {
        nominatimAddressCache.set(key, result);
        if (nominatimAddressCache.size > 500) nominatimAddressCache.delete(nominatimAddressCache.keys().next().value);
      }
      return result;
    } catch { return null; }
    finally { if (state.nominatimController === controller) state.nominatimController = null; }
  }
  async function nominatimPostalCode(lat, lon, requestId) {
    const key = postalCacheKey(lat, lon), cached = postalCodeCache.get(key);
    if (cached) return cached;
    const result = await nominatimAddressLookup(lat, lon, requestId);
    const postcode = result?.postcode || '';
    if (postcode) postalCodeCache.set(key, postcode);
    return postcode;
  }
  function addPostcodeToAddress(address, postcode) {
    const parts = String(address || '').split(/\s*,\s*/).filter(Boolean);
    if (parts.some((part) => part.toLocaleLowerCase() === postcode.toLocaleLowerCase())) return parts.join(', ');
    const countryIndex = parts.findIndex((part) => /^(india|united states|united kingdom|canada|australia|new zealand)$/i.test(part));
    parts.splice(countryIndex < 0 ? parts.length : countryIndex, 0, postcode);
    return parts.join(', ');
  }
  async function ensurePostalCode(lat, lon, requestId, knownPostcode = '') {
    if (knownPostcode) return;
    const originalAddress = fields.full.value.trim();
    setSearchStatus('Checking whether a PIN code is mapped for this location…');
    const postcode = await nominatimPostalCode(lat, lon, requestId);
    if (requestId !== state.locationGeneration) return;
    if (postcode) {
      if (fields.full.value.trim() === originalAddress) {
        fields.full.value = addPostcodeToAddress(originalAddress, postcode);
        updatePreview();
      }
      setSearchStatus('PIN code ' + postcode + ' added to the full address');
    } else {
      setSearchStatus('No PIN code is mapped for this exact point in available address data');
    }
  }
  async function reverseLookup(lat, lon, requestId, prioritizePoi = false) {
    setSearchStatus(prioritizePoi ? 'Finding the selected hospital or shop and its address…' : 'Finding a nearby place and full address…');
    let feature = null, networkError = false;
    if (prioritizePoi) {
      try { feature = nearestNamedPoiFeature(await photonReverse(lat, lon, 0.5, true), lat, lon, 450, true); }
      catch { networkError = true; }
      if (requestId !== state.locationGeneration) return;
    }
    if (!feature) {
      try {
        const nearby = await photonReverse(lat, lon, 0.25);
        feature = (prioritizePoi ? nearestNamedPoiFeature(nearby, lat, lon, 180) : nearestNamedPoiFeature(nearby, lat, lon, 90))
          || nearestAddressFeature(nearby, lat, lon);
      } catch { networkError = true; }
    }
    if (requestId !== state.locationGeneration) return;
    if (!feature) {
      try {
        const wider = await photonReverse(lat, lon, 2.5);
        feature = (prioritizePoi ? nearestNamedPoiFeature(wider, lat, lon, 450) : null)
          || nearestAddressFeature(wider, lat, lon);
      } catch { networkError = true; }
    }
    if (requestId !== state.locationGeneration) return;
    const knownFeature = knownPlaceAt(lat, lon);
    if (knownFeature && (!feature || !isNamedPoi(feature))) feature = knownFeature;
    if (feature) {
      const p = feature.properties || {}, coords = feature.geometry.coordinates;
      const place = partsFor(p);
      const distance = featureDistance(feature, lat, lon);
      const exact = (prioritizePoi || p._localVerified) ? null : await nominatimAddressLookup(lat, lon, requestId);
      const selected = exact?.place || place;
      fields.short.value = selected.short;
      fields.full.value = selected.full || 'Address details are not mapped for this place';
      if (exact?.place) setSearchStatus('Full address found for this pin');
      else if (distance > 250) setSearchStatus('Showing the nearest mapped place (' + (distance / 1000).toFixed(1) + ' km away); pin coordinates remain exact.');
      else setSearchStatus('Place name and full address found for this point');
      syncMarkerLabel();
      updatePreview();
      if (!selected.postcode) await ensurePostalCode(lat, lon, requestId);
    } else if (state.searchAnchor && distanceMeters(lat, lon, state.searchAnchor.lat, state.searchAnchor.lon) <= 2500) {
      fields.short.value = state.searchAnchor.short;
      fields.full.value = state.searchAnchor.full;
      setSearchStatus('Street address is not mapped at this exact pin; showing the searched village or place address.');
      syncMarkerLabel();
      updatePreview();
      if (!state.searchAnchor.postcode) {
        await ensurePostalCode(lat, lon, requestId);
      }
    } else {
      const fallback = await nominatimAddressLookup(lat, lon, requestId);
      if (fallback?.place && requestId === state.locationGeneration) {
        fields.short.value = fallback.place.short;
        fields.full.value = fallback.place.full;
        setSearchStatus('Full address found for this pin');
      } else {
        fields.short.value = 'Selected pin';
        fields.full.value = '';
        setSearchStatus(networkError
          ? 'Address service is unavailable. The pin coordinates stay exact; you can search or enter an address.'
          : 'No street address is mapped for this exact pin; try a nearby road or place.');
      }
      syncMarkerLabel();
      updatePreview();
    }
  }
  const KNOWN_LOCAL_PLACES = [
    {
      aliases: ['melan khurd bujurg', 'melan khurd buzurg', 'melan khurd'], name: 'Melan Khurd Bujurg',
      lat: 26.9319, lon: 82.9470, county: 'Mehdawal', district: 'Sant Kabir Nagar',
      state: 'Uttar Pradesh', postcode: '272125', country: 'India',
      kind: 'Village', approximate: true, radius: 1000
    },
    {
      aliases: ['sadhara'], name: 'Sadhara', lat: 26.672928, lon: 83.050462,
      city: 'Ghanghata', district: 'Sant Kabir Nagar', state: 'Uttar Pradesh', postcode: '272164', country: 'India',
      kind: 'Village', approximate: true, radius: 800
    },
    {
      aliases: ['sarauli', 'saruli'], name: 'Sarauli', lat: 26.7816159, lon: 83.0616419,
      county: 'Khalilabad', district: 'Sant Kabir Nagar', state: 'Uttar Pradesh', postcode: '272175', country: 'India',
      kind: 'Village', approximate: false, radius: 800
    }
  ];
  function localPlaceFeature(place) {
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [place.lon, place.lat] },
      properties: {
        name: place.name, city: place.city, county: place.county, district: place.district,
        state: place.state, postcode: place.postcode, country: place.country,
        _kind: place.kind, _approximate: place.approximate, _localVerified: true
      }
    };
  }
  function knownPlaceAt(lat, lon) {
    const match = KNOWN_LOCAL_PLACES.find((place) => distanceMeters(lat, lon, place.lat, place.lon) <= place.radius);
    return match ? localPlaceFeature(match) : null;
  }
  function localPlaceMatches(query) {
    const normalized = String(query || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/\b(punjab|jalandhar|gujarat|bhuj)\b/.test(normalized)) return [];
    const match = KNOWN_LOCAL_PLACES.find((place) => place.aliases.some((alias) => new RegExp('\\b' + alias + '\\b').test(normalized)));
    return match ? [localPlaceFeature(match)] : [];
  }
  function rankSearchResults(features, query) {
    const normalize = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const normalizedQuery = normalize(query);
    const context = normalizedQuery.split(/\s+/).filter((word) => word.length > 2 && !['india', 'village', 'street', 'road', 'near'].includes(word));
    return [...features].filter((feature) => {
      const code = String(feature.properties?.countrycode || feature.properties?.country_code || '').toLowerCase();
      return !code || code === 'in';
    }).sort((a, b) => {
      const text = (feature) => Object.values(feature.properties || {}).filter((value) => typeof value === 'string').join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const score = (feature) => {
        const p = feature.properties || {}, searchable = text(feature);
        const name = normalize(p.name);
        const exactName = normalizedQuery && (name === normalizedQuery || normalizedQuery.startsWith(name + ' ')) ? 100 : 0;
        const india = String(p.countrycode || p.country_code || '').toLowerCase() === 'in' || /\bindia\b/.test(searchable) ? 20 : 0;
        const locality = /village|hamlet|locality|town|city/i.test(String(p.osm_value || p.type || p.osm_type || '')) ? 10 : 0;
        return exactName + india + locality + context.reduce((total, word) => total + (searchable.includes(word) ? 1 : 0), 0);
      };
      const scoreDifference = score(b) - score(a);
      return scoreDifference || featureDistance(a, 22.5, 79) - featureDistance(b, 22.5, 79);
    });
  }
  function showResults(features, query = '') {
    const list = $('searchResults'); list.replaceChildren();
    const local = localPlaceMatches(query);
    features = [...local, ...rankSearchResults(features || [], query)];
    if (!features.length) { setSearchStatus('No places found. Try a village, street, landmark or full address.'); list.hidden = true; return; }
    for (const feature of features) {
      const p = feature.properties || {}; const coords = feature.geometry?.coordinates;
      if (!coords || !Number.isFinite(Number(coords[0])) || !Number.isFinite(Number(coords[1]))) continue;
      const place = partsFor(p); const button = document.createElement('button'); button.type = 'button'; button.className = 'result-button'; button.setAttribute('role', 'option');
      const pin = document.createElement('span'); pin.className = 'result-pin'; pin.textContent = '⌖';
      const text = document.createElement('span'); const title = document.createElement('b'); title.textContent = p.name || place.short; const detail = document.createElement('small'); detail.textContent = [place.full, p._kind ? `${p._kind}${p._approximate ? ' · approximate village center' : ''}` : ''].filter(Boolean).join(' · ');
      const arrow = document.createElement('span'); arrow.className = 'result-chevron'; arrow.textContent = '›'; text.append(title, detail); button.append(pin, text, arrow);
      button.addEventListener('click', () => { state.searchAnchor = { lat: Number(coords[1]), lon: Number(coords[0]), short: place.short, full: place.full, postcode: place.postcode }; fields.short.value = place.short; fields.full.value = place.full; $('locationSearch').value = p.name || place.short; list.hidden = true; selectCoordinates(Number(coords[1]), Number(coords[0]), false); syncMarkerLabel(); setSearchStatus(p._approximate ? `${p.name || 'Village'} found · approximate center; adjust the pin for the exact spot` : 'Place selected · adjust the pin for an exact spot'); if (!place.postcode) ensurePostalCode(Number(coords[1]), Number(coords[0]), state.locationGeneration); }); list.append(button);
    }
    list.hidden = list.childElementCount === 0; setSearchStatus(list.hidden ? 'No places found. Try a different search.' : `${list.childElementCount} real place${list.childElementCount === 1 ? '' : 's'} found · select one to pin it`);
  }
  async function searchPlace() {
    const query = $('locationSearch').value.trim(); $('searchResults').hidden = true;
    if (query.length < 2) { setSearchStatus('Enter at least two characters to search.'); return; }
    const button = $('searchButton'); button.disabled = true; button.textContent = 'Searching…'; setSearchStatus('Searching real places…');
    try {
      // Photon otherwise returns same-named places from anywhere in the world.
      // Bias its results toward India, matching this app's map region.
      const url = new URL('https://photon.komoot.io/api/'); url.search = new URLSearchParams({ q: query, limit: '20', lang: 'en', lat: '22.5', lon: '79', zoom: '5' });
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Search is unavailable right now. Please try again.');
      const data = await response.json(); showResults(data.features || [], query);
    } catch (error) {
      const local = localPlaceMatches(query);
      if (local.length) { showResults([], query); setSearchStatus(`${local[0].properties?.name || 'Village'} found · select it to use the verified locality address`); }
      else setSearchStatus(error.message || 'Could not reach place search. Check your internet connection.');
    }
    finally { button.disabled = false; button.innerHTML = 'Search <span aria-hidden="true">↗</span>'; }
  }
  function locateUser() {
    if (!navigator.geolocation) { toast('Location services are not available in this browser.'); return; }
    setSearchStatus('Waiting for your device location…');
    navigator.geolocation.getCurrentPosition((position) => { state.searchAnchor = null; selectCoordinates(position.coords.latitude, position.coords.longitude, true); setSearchStatus('Your current GPS position is selected'); }, (error) => { const message = error.code === 1 ? 'Allow location access in your browser, or search for a place.' : 'Could not get your position. Try searching for a place.'; setSearchStatus(message); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  }
  function fileSize(bytes) { return bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`; }
  async function handleFile(file) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { toast('Choose a JPG, PNG or WEBP image.'); return; }
    const generation = ++state.generation; state.file = file; state.dataUrl = null;
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl); const objectUrl = URL.createObjectURL(file); state.objectUrl = objectUrl; $('fileThumb').style.backgroundImage = `url("${objectUrl}")`;
    const image = new Image(); image.onload = async () => {
      if (generation !== state.generation) return;
      state.image = image; state.dataUrl = await readAsDataURL(file).catch(() => null);
      $('imageStatus').textContent = 'PHOTO READY'; $('imageStatus').classList.add('is-ready'); $('fileSummary').hidden = false; $('dropzone').hidden = true; $('fileName').textContent = file.name; $('fileDetails').textContent = `${fileSize(file.size)} · ${image.naturalWidth} × ${image.naturalHeight}`; $('previewFileName').textContent = file.name; $('previewDimensions').textContent = `${image.naturalWidth} × ${image.naturalHeight} · original image`; $('emptyPreview').hidden = true; $('previewCanvas').hidden = false; $('previewWatermark').hidden = false; updatePreview(); readExistingExif(file);
    }; image.onerror = () => toast('This image could not be opened. Try another file.'); image.src = objectUrl;
  }
  async function startLiveCamera() {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      toast('Live camera needs HTTPS. Open the app from its secure website.');
      return;
    }
    stopLiveCamera();
    try {
      state.cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: state.cameraFacing }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      const video = $('liveCameraVideo');
      video.srcObject = state.cameraStream;
      await video.play();
      if (!$('liveCameraDialog').open) $('liveCameraDialog').showModal();
      startLiveLocationWatch();
      updateCameraStamp();
      state.cameraClockTimer = setInterval(updateCameraStamp, 1000);
    } catch (error) {
      stopLiveCamera();
      if ($('liveCameraDialog').open) $('liveCameraDialog').close();
      toast(error.name === 'NotAllowedError' ? 'Allow camera access in your browser, then try again.' : 'Could not start the camera. Check that a camera is available.');
    }
  }
  function stopLiveCamera() {
    if (state.cameraStream) state.cameraStream.getTracks().forEach((track) => track.stop());
    state.cameraStream = null;
    if (state.cameraWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(state.cameraWatchId);
    state.cameraWatchId = null;
    if (state.cameraClockTimer) clearInterval(state.cameraClockTimer);
    state.cameraClockTimer = null;
    const video = $('liveCameraVideo');
    if (video) video.srcObject = null;
  }
  function updateCameraStamp() {
    const live = state.cameraLocation;
    const selected = currentPlace();
    const point = live || selected;
    const place = live
      ? (state.cameraResolvedPlace?.short || 'Current GPS location')
      : selected ? (fields.short.value.trim() || 'Selected location') : 'Waiting for GPS location';
    const address = live
      ? (state.cameraResolvedPlace?.full || 'GPS coordinates are updating live')
      : selected ? (fields.full.value.trim() || 'Selected map location') : (state.cameraLocationMessage || 'Allow location access to show the live stamp.');
    $('liveCameraTimestamp').textContent = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });
    $('liveCameraPlace').textContent = place;
    $('liveCameraAddress').textContent = address;
    $('liveCameraCoordinates').textContent = point
      ? `LAT ${point.lat.toFixed(6)} · LON ${point.lon.toFixed(6)}`
      : 'LAT — · LON —';
  }
  function startLiveLocationWatch() {
    state.cameraLocation = null;
    state.cameraResolvedPlace = null;
    state.cameraLastResolvedPoint = null;
    state.cameraLastResolvedAt = 0;
    if (!navigator.geolocation) {
      state.cameraLocationMessage = 'Location is unavailable in this browser.';
      updateCameraStamp();
      return;
    }
    state.cameraLocationMessage = 'Waiting for GPS location…';
    updateCameraStamp();
    state.cameraWatchId = navigator.geolocation.watchPosition((position) => {
      const point = { lat: position.coords.latitude, lon: position.coords.longitude };
      state.cameraLocation = point;
      state.cameraLocationMessage = '';
      updateCameraStamp();
      const movedMeters = state.cameraLastResolvedPoint
        ? distanceMeters(state.cameraLastResolvedPoint.lat, state.cameraLastResolvedPoint.lon, point.lat, point.lon)
        : Infinity;
      const timeSinceResolve = Date.now() - state.cameraLastResolvedAt;
      if (movedMeters < 300 && timeSinceResolve < 90000) return;
      state.cameraLastResolvedPoint = point;
      state.cameraLastResolvedAt = Date.now();
      const requestId = state.locationGeneration;
      nominatimAddressLookup(point.lat, point.lon, requestId).then((result) => {
        if (!state.cameraStream || requestId !== state.locationGeneration || !state.cameraLocation) return;
        if (distanceMeters(state.cameraLocation.lat, state.cameraLocation.lon, point.lat, point.lon) > 1000) return;
        state.cameraResolvedPlace = result?.place || null;
        updateCameraStamp();
      });
    }, (error) => {
      state.cameraLocation = null;
      state.cameraLocationMessage = error.code === 1
        ? 'Allow location access to show the live GPS stamp.'
        : 'GPS is unavailable. Choose a location on the map.';
      updateCameraStamp();
    }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
  }
  function closeLiveCamera() {
    stopLiveCamera();
    if ($('liveCameraDialog').open) $('liveCameraDialog').close();
  }
  function takeLivePhoto() {
    const video = $('liveCameraVideo');
    if (!video.videoWidth || !video.videoHeight) { toast('Camera is still starting. Try again in a moment.'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) { toast('Could not capture this photo. Try again.'); return; }
      const photo = new File([blob], `geotag-camera-${Date.now()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
      const captureTime = new Date();
      const localCaptureTime = new Date(captureTime.getTime() - captureTime.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      fields.time.value = localCaptureTime;
      const captureLocation = state.cameraLocation ? { ...state.cameraLocation } : null;
      closeLiveCamera();
      if (captureLocation) { state.searchAnchor = null; selectCoordinates(captureLocation.lat, captureLocation.lon, true); }
      handleFile(photo);
      if (!captureLocation && !currentPlace()) locateUser();
    }, 'image/jpeg', .95);
  }
  function readAsDataURL(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); }); }
  async function readExistingExif(file) {
    if (!window.exifr) return;
    try { const data = await exifr.parse(file, ['GPSLatitude', 'GPSLongitude']); if (data?.GPSLatitude !== undefined && data?.GPSLongitude !== undefined && !state.location) { const lat = data.GPSLatitude, lon = data.GPSLongitude; $('fileDetails').textContent += ' · GPS found'; selectCoordinates(lat, lon, true); } } catch { /* The file may have no EXIF block. */ }
  }
  function drawMapSnapshot(lat, lon, zoom, width = 170, height = 145, mapType = state.mapType) {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#718466'; ctx.fillRect(0, 0, width, height);
      // Never build the photo snapshot from an overly wide, low-detail view.
      // Esri's street/topo services are most reliable through z17; satellite
      // can safely use z18 for extra detail.
      const maxTileZoom = mapType === 'roadmap' || mapType === 'terrain' ? 17 : 18;
      const tileZoom = Math.max(16, Math.min(maxTileZoom, Math.round(zoom) + 2));
      const baseTemplate = { roadmap: streetMapUrl, satellite: imageryUrl, terrain: terrainUrl, hybrid: imageryUrl }[mapType] || imageryUrl;
      const addReferenceLabels = mapType === 'hybrid';
      // Keep street and terrain tiles at the same high zoom as the snapshot;
      // clamping them to z15 made the 256px tiles stretch and look blurry.
      const imageryZoom = tileZoom;
      const scale = 256 * 2 ** tileZoom; const latRad = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
      const cx = (lon + 180) / 360 * scale; const cy = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * scale;
      const imageryFactor = 2 ** (tileZoom - imageryZoom); const imageryTileSize = 256 * imageryFactor;
      const imageryStartX = Math.floor((cx - width / 2) / imageryTileSize), imageryEndX = Math.floor((cx + width / 2) / imageryTileSize);
      const imageryStartY = Math.floor((cy - height / 2) / imageryTileSize), imageryEndY = Math.floor((cy + height / 2) / imageryTileSize);
      const baseJobs = [];
      for (let x = imageryStartX; x <= imageryEndX; x++) for (let y = imageryStartY; y <= imageryEndY; y++) {
        if (y < 0 || y >= 2 ** imageryZoom) continue;
        const wrappedX = ((x % (2 ** imageryZoom)) + 2 ** imageryZoom) % (2 ** imageryZoom);
        const dx = Math.round(width / 2 + x * imageryTileSize - cx), dy = Math.round(height / 2 + y * imageryTileSize - cy);
        baseJobs.push(new Promise((done) => {
          const image = new Image(); image.crossOrigin = 'anonymous';
          image.onload = () => { ctx.drawImage(image, dx, dy, imageryTileSize, imageryTileSize); done(true); };
          image.onerror = () => done(false);
          image.src = baseTemplate.replace('{z}', imageryZoom).replace('{x}', wrappedX).replace('{y}', y);
        }));
      }
      Promise.all(baseJobs).then(() => {
        const startX = Math.floor((cx - width / 2) / 256), endX = Math.floor((cx + width / 2) / 256);
        const startY = Math.floor((cy - height / 2) / 256), endY = Math.floor((cy + height / 2) / 256); const labelJobs = [];
        const drawReferenceTile = (template, x, y, dx, dy, opacity = 1) => new Promise((done) => {
          const wrappedX = ((x % (2 ** tileZoom)) + 2 ** tileZoom) % (2 ** tileZoom);
          const image = new Image(); image.crossOrigin = 'anonymous';
          image.onload = () => { ctx.save(); ctx.globalAlpha = opacity; ctx.drawImage(image, dx, dy, 256, 256); ctx.restore(); done(true); };
          image.onerror = () => done(false);
          image.src = template.replace('{z}', tileZoom).replace('{x}', wrappedX).replace('{y}', y);
        });
        for (let x = startX; x <= endX; x++) for (let y = startY; y <= endY; y++) {
          if (y < 0 || y >= 2 ** tileZoom) continue;
          const dx = Math.round(width / 2 + x * 256 - cx), dy = Math.round(height / 2 + y * 256 - cy);
          if (addReferenceLabels) labelJobs.push(drawReferenceTile(placeLabelsUrl, x, y, dx, dy).then(() => drawReferenceTile(transportLabelsUrl, x, y, dx, dy, .72)));
        }
        Promise.all(labelJobs).then(() => {
          ctx.fillStyle = '#fb8054'; ctx.beginPath(); ctx.arc(width / 2, height / 2 - 3, 5, 0, 2 * Math.PI); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(width / 2, height / 2 - 3, 2.1, 0, 2 * Math.PI); ctx.fill();
          resolve(canvas);
        });
      });
    });
  }  function roundedRect(ctx, x, y, w, h, r) { const radius = Math.min(r, h / 2, w / 2); ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); }
  function shorten(ctx, text, width) { let result = String(text || ''); if (ctx.measureText(result).width <= width) return result; while (result.length > 1 && ctx.measureText(result + '…').width > width) result = result.slice(0, -1); return `${result.trimEnd()}…`; }
  function formatStamp(value) {
    const date = value ? new Date(value) : new Date(); if (!Number.isFinite(date.getTime())) return '';
    const two = (number) => String(number).padStart(2, '0');
    const d = `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
    const t = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: true }).format(date).toUpperCase();
    return `${d}  ${t}`;
  }
  function wrapText(ctx, text, maxWidth) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const candidate = line ? line + ' ' + word : word;
      if (ctx.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
      if (line) lines.push(line);
      if (ctx.measureText(word).width <= maxWidth) { line = word; continue; }
      let piece = '';
      for (const char of Array.from(word)) {
        if (piece && ctx.measureText(piece + char).width > maxWidth) { lines.push(piece); piece = char; }
        else piece += char;
      }
      line = piece;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }
  function drawMapPlaceLabel(ctx, label, x, y, width, height, baseFont) {
    const name = String(label || 'Selected place').split(',')[0].trim() || 'Selected place';
    const size = Math.max(8, Math.min(16, baseFont * 0.4));
    ctx.save();
    ctx.font = '700 ' + size + 'px sans-serif';
    const text = shorten(ctx, name, Math.max(24, width - 22));
    const boxW = Math.min(width - 10, ctx.measureText(text).width + 14);
    const boxH = size + 10;
    const markerX = x + width / 2, markerY = y + height / 2 - 3;
    const boxX = Math.max(x + 5, Math.min(x + width - boxW - 5, markerX - boxW / 2));
    const boxY = Math.max(y + 4, markerY - boxH - 9);
    ctx.beginPath();
    ctx.moveTo(markerX - 4, boxY + boxH - 1);
    ctx.lineTo(markerX, boxY + boxH + 4);
    ctx.lineTo(markerX + 4, boxY + boxH - 1);
    ctx.closePath(); ctx.fillStyle = 'rgba(13,25,20,.88)'; ctx.fill();
    roundedRect(ctx, boxX, boxY, boxW, boxH, Math.max(3, boxH * 0.32));
    ctx.fillStyle = 'rgba(13,25,20,.88)'; ctx.fill();
    ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.fillText(text, boxX + 7, boxY + boxH / 2, Math.max(20, boxW - 14));
    ctx.restore();
  }  function drawPhotoMapAttribution(ctx, x, y, width, height, baseFont) {
    const fontSize = Math.max(5, Math.min(8, baseFont * .18));
    const lineH = fontSize * 1.2;
    ctx.font = '500 ' + fontSize + 'px sans-serif';
    const credits = ['Imagery © Esri, Maxar, Earthstar Geographics, GIS User Community'];
    const lines = credits.flatMap((credit) => wrapText(ctx, credit, width - 8));
    const bandH = Math.min(height, Math.max(18, lines.length * lineH + 6));
    ctx.save();
    ctx.fillStyle = 'rgba(15,24,20,.82)';
    ctx.fillRect(x, y + height - bandH, width, bandH);
    ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    lines.forEach((line, index) => ctx.fillText(line, x + 4, y + height - bandH + 3 + lineH * (index + .5), width - 8));
    ctx.restore();
  }
  async function drawOverlay(canvas, image, place, options) {
    const ctx = canvas.getContext('2d', { alpha: false });
    const scale = Math.min(1.5, Math.max(.55, Number(fields.size.value) || .8));
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!fields.card.checked || !place) return;

    const w = canvas.width, h = canvas.height;
    const short = fields.short.value.trim() || 'Selected pin';
    const address = fields.full.value.trim();
    const addressLine = address || 'Address details are not mapped for this pin';
    const stamp = formatStamp(fields.time.value);
    const minSide = Math.min(w, h);
    const margin = Math.max(9, w * .025), bottom = Math.max(9, h * .025);
    const panelW = Math.max(100, w - margin * 2);
    const pad = Math.max(10, Math.min(38, minSide * .018 * scale));
    const titleFont = Math.max(12, Math.min(46, minSide * .028 * scale));
    const addressFont = Math.max(10, titleFont * .76);
    const stampFont = Math.max(13, titleFont * .9);
    const coordFont = Math.max(9, titleFont * .56);
    const hasMap = fields.miniMap.checked && w >= 310 && h >= 170;
    // Keep the mini-map in the same visual scale as the card text. The slider
    // therefore grows/shrinks the map, its label and its attribution together.
    const mapBaseW = Math.min(panelW * .24, Math.max(90, Math.min(w * .22, 250)));
    const mapW = hasMap ? Math.max(76, Math.min(panelW * .4, mapBaseW * scale)) : 0;
    let mapH = 0;
    const gap = hasMap ? pad : 0;
    const textW = Math.max(48, panelW - pad * 2 - mapW - gap);
    ctx.font = '700 ' + titleFont + 'px sans-serif';
    const titleLines = wrapText(ctx, short, textW);
    ctx.font = '400 ' + addressFont + 'px sans-serif';
    const addressLines = wrapText(ctx, addressLine, textW);

    const titleLineH = titleFont * 1.12;
    const addressLineH = addressFont * 1.3;
    const stampLineH = stampFont * 1.15;
    const coordLineH = coordFont * 1.2;
    const titleGap = Math.max(3, titleFont * .16);
    const stampGap = Math.max(4, addressFont * .28);
    const coordGap = Math.max(3, stampFont * .14);
    const textH = pad * 1.6 + titleLines.length * titleLineH + titleGap +
      addressLines.length * addressLineH + stampGap + stampLineH + coordGap + coordLineH;
    // Match the map height to the complete short-address-to-coordinates block.
    // Include the card's vertical breathing room so the map does not look
    // shorter than the first address row through the latitude/longitude row.
    if (hasMap) mapH = Math.max(110, textH);
    const cardH = Math.max(textH, mapH + pad * 1.6);
    const x = margin, y = Math.max(6, h - bottom - cardH);
    ctx.save();
    roundedRect(ctx, x, y, panelW, cardH, Math.max(7, pad * .48));
    ctx.fillStyle = 'rgba(17,29,24,.91)'; ctx.fill();

    let textX = x + pad;
    if (hasMap) {
      const map = await drawMapSnapshot(place.lat, place.lon, state.map?.getZoom() || 15, Math.round(mapW), Math.round(mapH), state.mapType);
      const mx = x + pad, my = y + (cardH - mapH) / 2;
      ctx.save(); roundedRect(ctx, mx, my, mapW, mapH, Math.max(3, pad * .34)); ctx.clip();
      ctx.drawImage(map, mx, my, mapW, mapH);
      drawMapPlaceLabel(ctx, short, mx, my, mapW, mapH, titleFont);
      drawPhotoMapAttribution(ctx, mx, my, mapW, mapH, titleFont);
      ctx.restore();
      const dotX = mx + mapW / 2, dotY = my + mapH / 2;
      ctx.beginPath(); ctx.arc(dotX, dotY, Math.max(5, titleFont * .3), 0, 2 * Math.PI); ctx.fillStyle = '#ef784d'; ctx.fill();
      ctx.beginPath(); ctx.arc(dotX, dotY, Math.max(2, titleFont * .13), 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill();
      textX = mx + mapW + gap;
    }

    let cursorY = y + pad * .8;
    ctx.textBaseline = 'top'; ctx.font = '700 ' + titleFont + 'px sans-serif'; ctx.fillStyle = '#fff';
    for (const line of titleLines) { ctx.fillText(line, textX, cursorY, textW); cursorY += titleLineH; }
    cursorY += titleGap;
    ctx.font = '400 ' + addressFont + 'px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.83)';
    for (const line of addressLines) { ctx.fillText(line, textX, cursorY, textW); cursorY += addressLineH; }
    cursorY += stampGap;
    ctx.font = '600 ' + stampFont + 'px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.fillText(stamp, textX, cursorY, textW); cursorY += stampLineH + coordGap;
    ctx.font = '500 ' + coordFont + 'px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.fillText('LAT ' + place.lat.toFixed(6) + '   LON ' + place.lon.toFixed(6), textX, cursorY, textW);
    ctx.restore();
  }  function updatePreview() {
    const hasLocation = !!currentPlace(); $('exifStatus').textContent = !fields.exif.checked ? 'EXIF GPS off' : hasLocation ? 'EXIF GPS ready to embed' : 'EXIF GPS ready when a location is set';
    clearTimeout(state.renderTimer); state.renderTimer = setTimeout(renderPreview, 65);
  }
  async function renderPreview() {
    if (!state.image) return;
    const place = currentPlace(); const canvas = $('previewCanvas'); canvas.width = state.image.naturalWidth; canvas.height = state.image.naturalHeight;
    await drawOverlay(canvas, state.image, place, {});
    $('downloadButton').disabled = false;
    if (place && fields.card.checked) { $('applyHint').textContent = fields.exif.checked ? 'Ready · location card and EXIF GPS metadata will be saved.' : 'Ready · location card will be added to the photo.'; $('applyHint').classList.add('is-ready'); }
    else if (place && fields.exif.checked) { $('applyHint').textContent = 'Ready · GPS coordinates will be embedded in EXIF metadata.'; $('applyHint').classList.add('is-ready'); }
    else { $('applyHint').textContent = place ? 'Your photo is ready to download.' : 'Choose a photo and a place to create your geotagged image.'; $('applyHint').classList.toggle('is-ready', !!place); }
  }
  function toDms(value, positiveRef, negativeRef) {
    const absolute = Math.abs(value); const degrees = Math.floor(absolute); const minutesDecimal = (absolute - degrees) * 60; const minutes = Math.floor(minutesDecimal); const seconds = (minutesDecimal - minutes) * 60;
    return [[degrees, 1], [minutes, 1], [Math.round(seconds * 10000), 10000]];
  }
  function addGpsMetadata(jpegUrl, place) {
    if (!window.piexif) throw new Error('EXIF support did not load. Reload the page while connected to the internet.');
    let exif; try { exif = state.dataUrl ? piexif.load(state.dataUrl) : piexif.load(jpegUrl); } catch { exif = piexif.load(jpegUrl); }
    exif['0th'] ||= {}; exif.Exif ||= {}; exif.GPS ||= {};
    const G = piexif.GPSIFD, I = piexif.ImageIFD, E = piexif.ExifIFD;
    const capture = new Date(fields.time.value || Date.now()); const two = (value) => String(value).padStart(2, '0'); const exifDate = `${capture.getFullYear()}:${two(capture.getMonth() + 1)}:${two(capture.getDate())} ${two(capture.getHours())}:${two(capture.getMinutes())}:${two(capture.getSeconds())}`;
    exif['0th'][I.Software] = 'GeoTag Studio'; exif['0th'][I.DateTime] = exifDate; exif['1st'] = {}; exif.thumbnail = null;
    exif.Exif[E.DateTimeOriginal] = exifDate; exif.GPS[G.GPSVersionID] = [2, 3, 0, 0]; exif.GPS[G.GPSLatitudeRef] = place.lat < 0 ? 'S' : 'N'; exif.GPS[G.GPSLatitude] = toDms(place.lat); exif.GPS[G.GPSLongitudeRef] = place.lon < 0 ? 'W' : 'E'; exif.GPS[G.GPSLongitude] = toDms(place.lon);
    return piexif.insert(piexif.dump(exif), jpegUrl);
  }
  function variedDownloadPlace(place) {
    const variants = [
      [1, 1], [-1, 2], [2, -1], [-2, -2]
    ];
    const [latStep, lonStep] = variants[state.downloadVariant++ % variants.length];
    const lat = Math.max(-90, Math.min(90, place.lat + latStep / 1000000));
    const lon = Math.max(-180, Math.min(180, place.lon + lonStep / 1000000));
    return { ...place, lat, lon };
  }
  async function downloadPhoto() {
    if (!state.image) { toast('Choose a photo first.'); return; }
    const place = currentPlace(); if (!place && fields.exif.checked) { setWarning('Choose a location before writing GPS metadata.'); $('locationSearch').focus(); toast('Choose a location before downloading.'); return; }
    if (!place && fields.card.checked) { setWarning('Choose a location before adding a location card.'); $('locationSearch').focus(); toast('Choose a location before downloading.'); return; }
    const button = $('downloadButton'); button.disabled = true; button.innerHTML = '<span>…</span> Preparing photo';
    try {
      const outputPlace = place ? variedDownloadPlace(place) : place;
      const canvas = document.createElement('canvas'); canvas.width = state.image.naturalWidth; canvas.height = state.image.naturalHeight;
      await drawOverlay(canvas, state.image, outputPlace, {});
      const jpeg = canvas.toDataURL('image/jpeg', .94); const output = fields.exif.checked && outputPlace ? addGpsMetadata(jpeg, outputPlace) : jpeg;
        const name = (state.file?.name || 'photo').replace(/\.[^.]+$/, ''); const link = document.createElement('a'); link.download = `${name}-geotagged.jpg`; link.href = output; document.body.appendChild(link); link.click(); link.remove(); toast(fields.exif.checked && place ? 'Your photo is saved with GPS coordinates in EXIF.' : 'Your photo is ready to save.');
    } catch (error) { console.error(error); toast(error.message || 'Could not prepare this image. Try another photo.'); }
    finally { button.disabled = false; button.innerHTML = '<span>↓</span> Download photo'; }
  }
  function removeImage() {
    ++state.generation; state.file = null; state.image = null; state.dataUrl = null; if (state.objectUrl) URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; $('fileThumb').style.backgroundImage = ''; $('imageInput').value = ''; $('fileSummary').hidden = true; $('dropzone').hidden = false; $('imageStatus').textContent = 'WAITING'; $('imageStatus').classList.remove('is-ready'); $('emptyPreview').hidden = false; $('previewCanvas').hidden = true; $('previewWatermark').hidden = true; $('previewCanvas').width = 0; $('previewCanvas').height = 0; $('downloadButton').disabled = true; $('previewFileName').textContent = 'No photo selected'; $('previewDimensions').textContent = 'Your updated photo preview'; $('applyHint').textContent = 'Choose a photo and a place to create your geotagged image.';
  }
  function setInitialTime() { const now = new Date(); now.setMinutes(now.getMinutes() - now.getTimezoneOffset()); fields.time.value = now.toISOString().slice(0, 16); }
  function bindEvents() {
    $('imageInput').addEventListener('change', (e) => handleFile(e.target.files?.[0])); $('removeImage').addEventListener('click', removeImage);
    $('liveCameraButton').addEventListener('click', startLiveCamera);
    $('closeCameraButton').addEventListener('click', closeLiveCamera);
    $('liveCameraDialog').addEventListener('close', stopLiveCamera);
    $('takePhotoButton').addEventListener('click', takeLivePhoto);
    $('switchCameraButton').addEventListener('click', () => { state.cameraFacing = state.cameraFacing === 'environment' ? 'user' : 'environment'; startLiveCamera(); });
    const drop = $('dropzone'); for (const name of ['dragenter', 'dragover']) drop.addEventListener(name, (event) => { event.preventDefault(); drop.classList.add('is-dragging'); }); for (const name of ['dragleave', 'drop']) drop.addEventListener(name, (event) => { event.preventDefault(); drop.classList.remove('is-dragging'); }); drop.addEventListener('drop', (event) => handleFile(event.dataTransfer?.files?.[0]));
    $('searchButton').addEventListener('click', searchPlace); $('locationSearch').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); searchPlace(); } }); $('locationSearch').addEventListener('input', () => { const clear = $('clearSearch'); clear.hidden = !$('locationSearch').value; if (!$('locationSearch').value) $('searchResults').hidden = true; }); $('clearSearch').addEventListener('click', () => { $('locationSearch').value = ''; $('clearSearch').hidden = true; $('searchResults').hidden = true; setSearchStatus('Search real places around the world'); $('locationSearch').focus(); });
    $('currentLocation').addEventListener('click', locateUser); $('mapLocate').addEventListener('click', locateUser);
    document.querySelectorAll('#mapStyleControls [data-map-type]').forEach((button) => button.addEventListener('click', () => setMapType(button.dataset.mapType)));
    fields.lat.addEventListener('change', () => { const place = currentPlace(); if (place) selectCoordinates(place.lat, place.lon, true); else setWarning('Please enter valid latitude and longitude values.'); }); fields.lon.addEventListener('change', () => { const place = currentPlace(); if (place) selectCoordinates(place.lat, place.lon, true); else setWarning('Please enter valid latitude and longitude values.'); });
    for (const input of [fields.short, fields.full, fields.time, fields.card, fields.miniMap, fields.exif]) input.addEventListener('input', () => { if (input === fields.short) syncMarkerLabel(); updatePreview(); }); fields.size.addEventListener('input', () => { $('sizeValue').textContent = `${Number(fields.size.value).toFixed(1)}×`; updatePreview(); }); $('applyButton').addEventListener('click', () => { const place = currentPlace(); if (!state.image) { toast('Choose a photo to get started.'); $('imageInput').click(); return; } if (!place) { toast('Search for a real place or drop a pin on the map.'); $('locationSearch').focus(); return; } renderPreview(); $('previewStage').scrollIntoView({ behavior: 'smooth', block: 'center' }); }); $('downloadButton').addEventListener('click', downloadPhoto);
    document.addEventListener('click', (event) => { if (!event.target.closest('.location-panel')) $('searchResults').hidden = true; });
  }
  setInitialTime(); bindEvents(); initMap();
})();




