import { arduino } from '../arduino.js';

const $ = (id) => document.getElementById(id);

/** Wires the "Arduino · IMU" section of the menu to the controller. */
export function setupArduinoPanel() {
  const s = arduino.settings;
  const connectBtn = $('ard-connect');

  // settings <-> controls
  const bind = (id, key, { type = 'value', label, fmt } = {}) => {
    const el = $(id);
    if (type === 'checked') el.checked = !!s[key];
    else el.value = key === 'smooth' ? Math.round(s[key] * 100) : s[key];
    const show = () => { if (label) $(label).textContent = fmt(el.value); };
    show();
    el.addEventListener('input', () => {
      if (type === 'checked') s[key] = el.checked;
      else if (key === 'smooth') s[key] = Number(el.value) / 100;
      else if (el.type === 'range') s[key] = Number(el.value);
      else s[key] = el.value;
      show();
      refreshEnabled();
      arduino.save();
    });
  };
  bind('ard-steer-axis', 'steerAxis');
  bind('ard-steer-inv', 'steerInvert', { type: 'checked' });
  bind('ard-range', 'steerRange', { label: 'ard-range-val', fmt: (v) => `${v}°` });
  bind('ard-smooth', 'smooth', { label: 'ard-smooth-val', fmt: (v) => `${v}%` });
  bind('ard-pedals', 'pedals');
  bind('ard-pedal-axis', 'pedalAxis');
  bind('ard-pedal-inv', 'pedalInvert', { type: 'checked' });
  bind('ard-prange', 'pedalRange', { label: 'ard-prange-val', fmt: (v) => `${v}°` });

  function refreshEnabled() {
    const imuPedals = s.pedals === 'imu';
    for (const id of ['ard-pedal-axis', 'ard-pedal-inv', 'ard-prange']) $(id).disabled = !imuPedals;
    $('ard-calib').disabled = !arduino.active;
  }

  function refreshStatus() {
    const dot = $('ard-dot');
    dot.className = 'ard-dot';
    if (!arduino.supported) {
      $('ard-label').textContent = 'Web Serial non disponibile';
      $('ard-sub').textContent = 'Apri il simulatore con Chrome o Edge (da localhost).';
      connectBtn.disabled = true;
    } else if (!arduino.connected) {
      $('ard-label').textContent = arduino.error || 'Non connesso';
      $('ard-sub').textContent = 'Arduino Nano + MPU6050 · firmware Playbook · 115200 baud';
      connectBtn.textContent = 'Connetti scheda';
    } else if (!arduino.hasImu) {
      dot.classList.add('warn');
      $('ard-label').textContent = 'Scheda connessa · IMU non trovata';
      $('ard-sub').textContent = arduino.firmware || 'In attesa dei dati… controlla SDA→A4, SCL→A5, poi premi reset sul Nano.';
      connectBtn.textContent = 'Disconnetti';
    } else {
      dot.classList.add('on');
      $('ard-label').textContent = 'IMU connessa';
      $('ard-sub').textContent = `${arduino.firmware || 'firmware Playbook'} · ${arduino.rate || '…'} letture/s`;
      connectBtn.textContent = 'Disconnetti';
    }
    refreshEnabled();
  }

  connectBtn.addEventListener('click', async () => {
    arduino.error = '';
    try {
      if (arduino.connected) await arduino.disconnect();
      else await arduino.connect();
    } catch (e) {
      // the user closing the port picker is not an error worth showing
      if (e && e.name !== 'NotFoundError') arduino.error = e.message.includes('open') ? 'Porta occupata (chiudi il Monitor seriale)' : e.message;
    }
    refreshStatus();
  });
  $('ard-calib').addEventListener('click', () => arduino.calibrate());
  arduino.addEventListener('status', refreshStatus);

  // live meters (menu only)
  let lastStatus = 0;
  const tick = (now) => {
    requestAnimationFrame(tick);
    if (document.getElementById('menu').classList.contains('hidden')) return;
    const setMeter = (id, v) => {
      const el = $(id);
      el.style.left = v >= 0 ? '50%' : `${50 + v * 50}%`;
      el.style.width = `${Math.abs(v) * 50}%`;
    };
    if (arduino.active) {
      const st = arduino.rawSteer();
      setMeter('ard-steer', -st); // drawn so that turning right moves the bar right
      const deg = Math.round(st * s.steerRange);
      $('ard-steer-val').textContent = `${deg > 0 ? '◀ ' : deg < 0 ? '▶ ' : ''}${Math.abs(deg)}°`;
      if (s.pedals === 'imu') {
        const p = arduino.rawPedal();
        setMeter('ard-pedal', p);
        $('ard-pedal-val').textContent = p > 0.02 ? `gas ${Math.round(p * 100)}%` : p < -0.02 ? `freno ${Math.round(-p * 100)}%` : '0';
      } else {
        setMeter('ard-pedal', 0);
        $('ard-pedal-val').textContent = 'tastiera';
      }
    } else {
      setMeter('ard-steer', 0); setMeter('ard-pedal', 0);
      $('ard-steer-val').textContent = '—'; $('ard-pedal-val').textContent = '—';
    }
    if (now - lastStatus > 1000) { lastStatus = now; refreshStatus(); }
  };
  requestAnimationFrame(tick);
  refreshStatus();
}
