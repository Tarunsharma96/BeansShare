// A turning globe that marks where a build was downloaded. Drawn here, so no map service learns who the testers are.
(() => {
  const canvas = document.querySelector('.globe canvas');
  if (!canvas) return;

  // Simplified coastlines: longitude, latitude, and so on around each piece of land.
  const LAND = [
    // Americas
    [-168, 66, -166, 68, -156, 71, -141, 70, -128, 70, -115, 68, -108, 68, -95, 68, -94, 72, -90, 69, -85, 69, -82, 67, -87, 64, -94, 61, -94, 58, -88, 56.5, -82, 55, -82, 52, -79, 51.5, -79, 55, -77, 57, -78, 62, -73, 62, -70, 61, -66, 58.5, -64, 60, -61, 56, -56, 53, -56, 51.5, -60, 50, -66, 50, -65, 48, -61, 46, -64, 44, -67, 44.5, -70, 43.5, -70, 41.7, -74, 40.5, -76, 37, -76, 35, -81, 31.5, -80, 26.5, -81, 25, -83, 29, -85, 30, -89, 30, -94, 29.5, -97, 28, -97.5, 22, -95, 18.5, -91, 18.5, -90, 21, -87, 21.5, -88, 16, -83, 15, -83.5, 11, -81, 9, -77.5, 8.5, -80, 7.3, -83, 8.3, -86, 11, -88, 13, -92, 14.5, -96, 15.7, -102, 18, -105.5, 20, -106, 23, -109.5, 27, -113, 31.2, -114.7, 31.5, -112, 28, -110, 23, -112, 25, -115, 28, -117, 32.5, -120.5, 34.5, -122.5, 37.5, -124.3, 40.5, -124, 46, -123, 49, -128, 51, -130.5, 55, -135, 58.5, -140, 60, -146, 61, -151, 59.5, -154, 58, -160, 55.5, -164, 54.7, -158, 58.5, -162, 59, -166, 61.5, -161, 64, -166, 64.5],
    [-73, 78, -60, 82, -32, 83.5, -20, 81, -19, 76, -22, 71, -32, 68, -40, 65, -44, 60, -51, 62, -54, 67, -54, 71, -60, 76],
    [-62, 66.5, -65, 63, -72, 64, -78, 65, -73, 68, -80, 70, -89, 71, -85, 73.5, -78, 73, -68, 70],
    [-117, 70, -105, 69, -102, 70, -105, 73, -115, 73], [-90, 77, -80, 76, -76, 79, -62, 82.5, -75, 83, -92, 81], [-125, 72, -120, 71.5, -118, 74, -124, 74],
    [-59, 47.7, -53, 46.7, -53, 49, -56, 51.5], [-85, 22, -80, 23.3, -74, 20.4, -78, 19.8], [-74.4, 18.2, -68.4, 18.2, -70, 19.9, -73, 20],
    [-77.5, 8.5, -75, 11, -72, 12, -68, 11, -62, 10.5, -57, 6, -51, 4.5, -50, 0, -44, -2.5, -39, -3.5, -35, -6, -35, -9, -39, -13, -39, -18, -41, -22, -48, -25.5, -49, -29, -53, -34, -57, -35, -57, -38, -62, -39, -65, -42, -67, -46, -66, -48, -69, -52, -65, -55, -71, -55, -75, -50, -74, -44, -73, -38, -71.5, -30, -70, -19, -76, -14, -81, -6, -80, -2.5, -80, 1, -77.5, 4],
    // Africa
    [-6, 35.8, 10, 37.3, 11, 34, 20, 31, 22, 33, 29, 31, 32.5, 31.2, 32.7, 29.5, 35.5, 24, 37.5, 19, 39.5, 15.5, 43, 12, 44, 10.5, 51, 12, 48, 5, 42, -1.5, 39, -6, 40.5, -11, 40.5, -15, 35, -20, 35.5, -24, 32.5, -27, 30, -31, 26, -34, 19, -34.7, 17, -30, 14.5, -23, 12, -17, 13.5, -11, 12, -5, 9, -1, 9.5, 4, 5, 5.5, -2, 5, -8, 4.5, -13, 8.5, -17, 14.5, -16.5, 20, -13, 27.5, -9.8, 31],
    [49.3, -12, 50.3, -16, 47, -25, 44, -25, 43.5, -22, 44.5, -16],
    // Europe and Asia
    [-9, 37, -9, 43, -1.5, 43.5, -1.5, 46.5, -4.5, 48.3, 1.5, 50, 4, 52, 8, 53.7, 8, 57, 10.5, 57.5, 10.5, 54.5, 14, 54, 19, 54.5, 21, 56, 24, 59.2, 30, 60, 22.5, 60, 21.5, 62, 25, 65.5, 22, 65.8, 17.5, 62, 18.5, 60, 16, 56.5, 13, 55.5, 11, 59, 7, 58, 5, 61, 12, 65.5, 18, 69.5, 26, 71, 32, 69.7, 41, 67, 38, 64, 44, 66, 46, 68.3, 54, 68.5, 60, 69.5, 68, 68.5, 67, 72, 73, 72.5, 80, 73, 87, 75, 104, 77.5, 113, 74, 128, 72.5, 140, 72.5, 160, 70, 171, 70, 180, 69, 180, 65, 177, 62.5, 170, 60, 163, 59.5, 162, 56, 157, 51, 156, 57, 163, 61.5, 155, 59.3, 142, 59, 136, 54.5, 141, 53, 140, 48, 135, 43.5, 130.5, 42.5, 127.5, 39.5, 129.3, 37, 129, 35, 126.3, 34.5, 126.5, 37.5, 125, 39.5, 121.5, 39, 118, 39, 119, 37.3, 122.5, 37.2, 119.5, 35, 122, 31, 121, 28, 117, 23.5, 110.5, 21, 108, 21.5, 106, 19, 109, 13, 107, 10.5, 105, 8.7, 105, 10.5, 101, 13.3, 99.5, 10, 103.5, 4, 103.5, 1.4, 101, 3, 98.3, 8.5, 98, 15.5, 94.5, 16, 92, 22, 87, 21.5, 80.2, 15, 80, 11, 77.5, 8, 74, 15, 72.7, 20.5, 70, 21, 67, 25, 61, 25.2, 57, 27, 51, 28, 48.5, 30, 48, 29.5, 50, 26.5, 51.3, 25, 54, 24, 56.3, 26, 59.8, 22.5, 55, 17.5, 45, 12.8, 43, 14, 39, 21, 35, 28, 34.5, 31.2, 36, 36, 30.5, 36.5, 27, 37, 26.3, 40, 31, 41.2, 38, 41, 41.5, 42, 37, 45, 39, 47, 35, 46, 33.5, 44.5, 31, 46.5, 28.5, 43.5, 28.5, 41.3, 23.5, 40.5, 24, 37.7, 22, 36.6, 19.5, 41, 14, 45, 13, 44, 18.3, 40, 16, 38, 12.3, 41.7, 9, 44.3, 3.3, 43, 0, 39.5, -2, 36.8, -5.5, 36],
    [-5.5, 50, 1.3, 51, 1.7, 52.7, 0, 53.5, -2, 56, -2, 57.5, -3, 58.6, -6, 57.5, -3.2, 54.5, -5, 52], [-10, 51.7, -6.3, 52.2, -6, 54.8, -9.8, 54.3], [-24, 65.5, -21.5, 64, -18.5, 63.4, -13.7, 65, -16, 66.5, -22, 66.3],
    [11, 79, 17, 76.7, 25, 80], [52, 71, 57, 70.7, 60, 75, 68, 76.7, 58, 75.5], [8.3, 39, 9.8, 39, 9.5, 43, 8.4, 42], [12.5, 38, 15.5, 38, 15, 36.6],
    [130, 31.3, 132, 33.5, 136, 33.5, 140.5, 35.2, 142, 39.5, 141.3, 41.4, 139.5, 38.5, 136, 36.5, 131, 34.6], [140, 42, 145.5, 43.3, 142, 45.4], [142, 46, 144, 49, 143, 54],
    [120.2, 23, 121, 22, 122, 25], [108.7, 19.5, 110, 18.3, 111, 20], [79.8, 8, 80.5, 6, 81.8, 7, 80.2, 9.8],
    [120, 16, 121, 14, 124, 13, 122, 18.4, 120.6, 18.4], [122, 7, 125.5, 6, 126.4, 8, 125, 9.8], [122, 10.5, 124.5, 10, 125.5, 12],
    [95.3, 5.5, 98, 4, 104, -2, 106, -5.8, 102, -4.5, 98.5, 1.5], [105.3, -6.5, 108.5, -6.6, 114.5, -7.5, 114.3, -8.7, 108, -8], [109, 1.5, 113, 3, 117, 7, 119, 5, 117.5, 1, 116, -4, 110.3, -2.9],
    [119.5, -5.5, 121, -3, 123, -4.5, 121.5, -1, 125, 1.5, 120, 1, 119, -3], [131, -1, 135, -3.3, 141, -2.6, 147.5, -6, 150.5, -10.5, 143, -9, 138, -8.3, 138, -5.5, 133, -4],
    // Australia and New Zealand
    [114, -22, 122, -18, 129, -15, 131, -11.7, 136, -12, 135.5, -15, 140.5, -17.5, 142.5, -10.8, 146, -19, 153, -25.5, 153, -31, 150, -37.5, 146.5, -39, 140.5, -38, 138, -35, 135.5, -34.7, 131, -31.5, 124, -33, 118, -35, 115, -34, 115.5, -31],
    [144.7, -40.8, 148.3, -41, 147, -43.5], [173, -34.5, 178.4, -37.8, 175.3, -41.5, 173.8, -39.3, 174.7, -37], [172.7, -40.6, 174, -41.5, 171, -44.5, 168.5, -46.6, 166.6, -45.8],
    // Antarctica
    [-180, -90, -180, -78, -160, -77, -150, -76, -130, -74, -100, -73, -75, -73, -68, -67, -57, -63.5, -62, -72, -62, -76, -35, -78, -25, -74, -10, -71, 30, -69, 55, -66.5, 90, -66.5, 135, -66, 160, -69, 170, -72, 165, -78, 180, -78, 180, -90],
  ];
  const CASPIAN = [47, 45, 51, 47, 53.5, 45, 53, 41, 54, 37, 49, 37.5, 49.5, 41];

  const inside = (shape, lon, lat) => {
    let hit = false;
    for (let i = 0, j = shape.length - 2; i < shape.length; j = i, i += 2) {
      const [x1, y1, x2, y2] = [shape[i], shape[i + 1], shape[j], shape[j + 1]];
      if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) hit = !hit;
    }
    return hit;
  };
  const RAD = Math.PI / 180;
  const vector = (lon, lat) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];

  const STEP = 1.9; // degrees between dots
  const dots = [];
  for (let lat = -84; lat < 84; lat += STEP) {
    const count = Math.round((360 * Math.cos(lat * RAD)) / STEP);
    for (let i = 0; i < count; i++) {
      const lon = -180 + (360 * i) / count;
      if (LAND.some((shape) => inside(shape, lon, lat)) && !inside(CASPIAN, lon, lat)) dots.push(vector(lon, lat));
    }
  }

  const buttons = [...document.querySelectorAll('.places [data-lat]')];
  const pins = buttons.map((button) => {
    const [lon, lat] = [Number(button.dataset.lon), Number(button.dataset.lat)];
    return { button, lon, lat, at: vector(lon, lat), radius: 3.5 + Math.min(4, Math.log2(Number(button.dataset.count))) };
  });

  const COLORS = {
    light: { glow: '147 197 253', glowStrength: '45%', sea: ['#f7fbff', '#d9e9ff', '#a8caf9'], land: '#2563eb', pin: '#ea580c', chosen: '#be123c' },
    dark: { glow: '96 165 250', glowStrength: '55%', sea: ['#2b55b8', '#172f6e', '#0b1739'], land: '#a9ccff', pin: '#fb923c', chosen: '#fde047' },
  };

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const context = canvas.getContext('2d');
  let lon = pins[0]?.lon ?? 78;
  let lat = Math.max(-35, Math.min(35, pins[0]?.lat ?? 20));
  let chosen = null;
  let drag = null;
  let restUntil = 0; // turns again a moment after it's let go
  let visible = false;
  let last = 0;

  function draw(now) {
    const colors = COLORS[document.documentElement.dataset.theme] ?? COLORS.light;
    const size = canvas.clientWidth;
    const scale = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(size * scale)) canvas.width = canvas.height = Math.round(size * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, size, size);
    const middle = size / 2;
    const radius = size * 0.44;

    const glow = context.createRadialGradient(middle, middle, radius * 0.96, middle, middle, size / 2);
    glow.addColorStop(0, `rgb(${colors.glow} / ${colors.glowStrength})`);
    glow.addColorStop(1, `rgb(${colors.glow} / 0%)`);
    context.fillStyle = glow;
    context.fillRect(0, 0, size, size);

    const sea = context.createRadialGradient(middle - radius * 0.4, middle - radius * 0.45, radius * 0.1, middle, middle, radius);
    sea.addColorStop(0, colors.sea[0]);
    sea.addColorStop(0.55, colors.sea[1]);
    sea.addColorStop(1, colors.sea[2]);
    context.fillStyle = sea;
    context.beginPath();
    context.arc(middle, middle, radius, 0, 7);
    context.fill();

    // Turns a point to where it faces now: right, up and towards the viewer.
    const [sinLon, cosLon, sinLat, cosLat] = [Math.sin(lon * RAD), Math.cos(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD)];
    const turn = ([x, y, z]) => {
      const front = x * cosLon + y * sinLon;
      return [middle + radius * (y * cosLon - x * sinLon), middle - radius * (z * cosLat - front * sinLat), front * cosLat + z * sinLat];
    };

    const dot = Math.max(0.9, size / 330);
    context.fillStyle = colors.land;
    for (const place of dots) {
      const [x, y, depth] = turn(place);
      if (depth <= 0.02) continue;
      context.globalAlpha = 0.2 + 0.75 * depth;
      context.beginPath();
      context.arc(x, y, dot * (0.55 + 0.45 * depth), 0, 7);
      context.fill();
    }

    for (const [i, pin] of pins.entries()) {
      const [x, y, depth] = turn(pin.at);
      if (depth <= 0.03) continue;
      const pulse = still.matches ? 0.4 : (now / 1800 + i * 0.37) % 1;
      const active = pin === chosen;
      context.fillStyle = context.strokeStyle = active ? colors.chosen : colors.pin;
      context.globalAlpha = (1 - pulse) * 0.8 * depth;
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(x, y, pin.radius + pulse * 14, 0, 7);
      context.stroke();
      context.globalAlpha = 0.4 + 0.6 * depth;
      context.beginPath();
      context.arc(x, y, pin.radius + (active ? 1.5 : 0), 0, 7);
      context.fill();
      context.globalAlpha = 1;
    }
    context.globalAlpha = 1;
  }

  function frame(now) {
    if (!visible) return;
    const passed = Math.min(60, now - last);
    last = now;
    if (chosen && !drag) {
      const away = ((((chosen.lon - lon) % 360) + 540) % 360) - 180; // the short way round
      const ease = still.matches ? 1 : 1 - 0.994 ** passed;
      lon += away * ease;
      lat += (Math.max(-60, Math.min(60, chosen.lat)) - lat) * ease;
    } else if (!drag && !still.matches && now > restUntil) lon += passed * 0.009;
    draw(now);
    requestAnimationFrame(frame);
  }
  new IntersectionObserver(([entry]) => {
    const was = visible;
    visible = entry.isIntersecting;
    if (visible && !was) requestAnimationFrame(frame); // no work while it's out of sight
  }).observe(canvas);

  const choose = (pin) => {
    chosen = pin;
    for (const each of pins) each.button.setAttribute('aria-pressed', each === pin);
  };
  for (const pin of pins) pin.button.addEventListener('click', () => choose(chosen === pin ? null : pin));

  canvas.addEventListener('pointerdown', (event) => {
    choose(null);
    drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const speed = 130 / canvas.clientWidth;
    lon -= (event.clientX - drag.x) * speed;
    lat = Math.max(-80, Math.min(80, lat + (event.clientY - drag.y) * speed));
    drag = { x: event.clientX, y: event.clientY };
  });
  const letGo = () => {
    drag = null;
    restUntil = performance.now() + 2500;
  };
  canvas.addEventListener('pointerup', letGo);
  canvas.addEventListener('pointercancel', letGo);
})();
