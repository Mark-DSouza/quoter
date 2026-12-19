// The hour selects the orbits. Elapsed time moves the particles along them.
(function () {
  "use strict";

  var container = document.getElementById("galaxy");
  var canvas = container.querySelector("canvas");
  var ctx = canvas.getContext && canvas.getContext("2d");
  if (!ctx) return;

  var palettes = [
    ["#100b06", "#ef9d45", "#ffe0a4"],
    ["#040917", "#447eee", "#9feaff"],
    ["#100717", "#b457ae", "#ffbc92"],
    ["#020f13", "#218fa8", "#a7ffdf"],
    ["#090617", "#785bea", "#ffc0df"]
  ];
  var HOUR = 3600000;
  var TAU = Math.PI * 2;
  var sky = document.createElement("canvas");
  var motion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  var hour, colors, radius, tilt, depth, bend, centerX, centerY;
  var particles = [];
  var gpu = null;

  function buildScene() {
    hour = Math.floor(Date.now() / HOUR);
    var seed = hour;
    function random() {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    var w = window.innerWidth;
    var h = window.innerHeight;
    random(); // Discard the first sample, which barely changes between consecutive seeds.
    colors = palettes[Math.floor(random() * palettes.length)];
    if (gpu) {
      gpu.configure(random, colors, w, h);
      return;
    }

    // Canvas 2D fallback for old Chrome and devices without GPU support.
    var scale = Math.min(window.devicePixelRatio || 1, 2, 1600 / Math.max(w, h));
    w = sky.width = canvas.width = Math.round(w * scale);
    h = sky.height = canvas.height = Math.round(h * scale);
    radius = Math.min(w * 0.43, h * 0.39);
    tilt = (random() - 0.5) * 0.64;
    depth = 0.16 + random() * 0.22;
    bend = 0.9 + random() * 0.55;

    // Cache the distant stars and diffuse light once per scene.
    var bg = sky.getContext("2d");
    bg.fillStyle = colors[0];
    bg.fillRect(0, 0, w, h);
    var i;
    for (i = 0; i < 4200; i++) {
      var x = random() * w;
      var y = random() * h;
      var size = 0.35 + Math.pow(random(), 7) * 1.6;
      bg.globalAlpha = random() * 0.7;
      bg.fillStyle = i % 3 ? colors[2] : "#fff";
      bg.fillRect(x, y, size, size);
    }
    centerX = w * (0.38 + random() * 0.24);
    centerY = h * (0.42 + random() * 0.12);

    var speed = 0.45 + 0.3 * random();
    particles.length = 0;
    var count = Math.min(6400, Math.max(2400, Math.round(radius * 16)));
    for (i = 0; i < count; i++) {
      var r = 0.69 + Math.pow(random(), 2.35) * 3.9;
      // Inner orbits overtake the outer ones. A little vertical scatter
      // gives the disc thickness when seen nearly edge-on.
      particles.push({
        r: r,
        offset: (random() + random() - 1) * 0.16,
        phase: random() * TAU,
        speed: speed * (0.9 + random() * 0.2) / Math.pow(r, 1.28),
        tail: (0.035 + random() * 0.48) / Math.sqrt(r),
        size: 0.5 + random() * 1.3
      });
    }

    bg.translate(centerX, centerY);
    bg.rotate(tilt);
    bg.globalCompositeOperation = "lighter";
    bg.strokeStyle = colors[1];
    bg.globalAlpha = 0.012;
    for (i = 0; i < 320; i++) {
      bg.lineWidth = radius * (0.04 + random() * 0.35);
      bg.beginPath();
      trace(bg, particles[i], 0, TAU, 100, 0);
      bg.stroke();
    }
  }

  // Perspective stretches the foreground. The far side rises into an arch.
  // Trace up to the current position so a dropped frame never breaks a trail.
  function trace(context, p, angle, length, steps, pointSize) {
    var x, y;
    for (var j = 0; j <= steps; j++) {
      var t = angle - length * (1 - j / steps);
      var s = Math.sin(t);
      var scale = radius / (1 - 0.13 * p.r * s);
      x = scale * p.r * Math.cos(t);
      y = scale * (p.r * depth * s + p.offset + (s < 0 ? bend * s * s * s : 0));
      if (j === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    if (pointSize) context.fillRect(x, y, pointSize, pointSize);
  }

  function draw(now) {
    var seconds = (now - hour * HOUR) / 1000;
    if (gpu) {
      try {
        gpu.draw(seconds);
        return;
      } catch (error) {
        useFallback();
        return;
      }
    }
    ctx.drawImage(sky, 0, 0);
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(tilt);
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = colors[2];
    // Batch fine trails together, interleaving a few brighter filaments.
    var weight = Math.max(0.75, radius / 260);
    for (var i = 0; i < particles.length; i++) {
      if (i % 48 === 0) {
        ctx.beginPath();
        ctx.strokeStyle = i % 144 ? colors[1] : colors[2];
        ctx.lineWidth = weight * (i % 192 ? 0.65 : 1.35);
        ctx.globalAlpha = 0.75;
      }
      var p = particles[i];
      trace(ctx, p, p.phase + seconds * p.speed, p.tail, 6, weight * p.size);
      if (i % 48 === 47 || i === particles.length - 1) {
        ctx.globalAlpha = i % 144 < 48 ? 0.13 : 0.22;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  var frame, hourTimer, resizeTimer, lastDraw;
  function animate() {
    frame = window.requestAnimationFrame(animate);
    var now = Date.now();
    // Let the GPU follow the display. Only throttle the CPU-based fallback.
    if (gpu || now - lastDraw >= 32 || now < lastDraw) {
      draw(now);
      lastDraw = now;
    }
  }

  function refresh() {
    if (frame != null) window.cancelAnimationFrame(frame);
    clearTimeout(hourTimer);
    if (document.hidden) return;
    if (hour !== Math.floor(Date.now() / HOUR)) buildScene();
    lastDraw = Date.now();
    if (window.requestAnimationFrame && window.cancelAnimationFrame && !(motion && motion.matches)) {
      frame = window.requestAnimationFrame(animate);
    }
    hourTimer = setTimeout(refresh, Math.max(1, (hour + 1) * HOUR - Date.now()));
    draw(lastDraw);
  }

  function useFallback() {
    if (!gpu) return;
    var previous = gpu;
    gpu = null;
    container.replaceChild(canvas, previous.canvas);
    hour = null;
    refresh();
    previous.dispose();
  }

  document.addEventListener("visibilitychange", refresh, false);
  if (motion && motion.addListener) motion.addListener(refresh);
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      hour = null;
      refresh();
    }, 150);
  }, false);
  refresh();

  // Keep the quote and 2D animation usable during shader startup or if
  // this browser cannot parse or load the separate Three.js bundle.
  if (navigator.gpu || window.WebGL2RenderingContext) {
    var script = document.createElement("script");
    script.src = "./galaxy-3d.js";
    script.onload = function () {
      if (!window.GalaxyScene) return;
      window.GalaxyScene.create(useFallback).then(function (scene) {
        if (!scene) return; // This WebGL backend can't render the bloom targets.
        gpu = scene;
        container.replaceChild(gpu.canvas, canvas);
        particles.length = 0;
        sky.width = canvas.width = 0;
        hour = null;
        refresh();
      }).catch(useFallback);
    };
    document.body.appendChild(script);
  }
})();
