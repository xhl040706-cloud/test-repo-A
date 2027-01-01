(() => {
  'use strict';

  const CABIN_LABELS = { economy: '经济舱', business: '公务舱', first: '头等舱' };
  const REQUEST_TIMEOUT_MS = 10000;
  const state = { monitors: [], currentDetailId: null, toastTimer: null };

  const $ = (id) => document.getElementById(id);

  async function request(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const options = { method, headers: {}, signal: controller.signal };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    try {
      const response = await fetch(path, options);
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const error = payload && payload.error ? payload.error : {};
        const err = new Error(error.message || `请求失败（HTTP ${response.status}）`);
        err.code = error.code || 'unknown';
        throw err;
      }
      return payload && Object.prototype.hasOwnProperty.call(payload, 'data') ? payload.data : payload;
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw new Error('请求超时，请稍后重试');
      }
      if (error instanceof TypeError) {
        throw new Error('网络异常，无法连接服务');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function showToast(message, isError = false) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.remove('hidden');
    toast.classList.toggle('toast-error', Boolean(isError));
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 3000);
  }

  function formatDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function formatMoney(value, currency) {
    if (value === null || value === undefined) return '暂无';
    return `${currency || 'CNY'} ${value}`;
  }

  function cabinLabel(cabin) {
    return CABIN_LABELS[cabin] || cabin;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderMonitorCard(monitor) {
    const card = document.createElement('article');
    card.className = 'monitor-card';
    card.dataset.monitorId = String(monitor.id);

    const head = el('div', 'card-head');
    const routeWrap = el('div');
    routeWrap.appendChild(el('div', 'route', `${monitor.origin} → ${monitor.destination}`));
    routeWrap.appendChild(el('div', 'depart-date', `${monitor.depart_date} · ${cabinLabel(monitor.cabin)}`));
    head.appendChild(routeWrap);
    const badge = el('span', `status-badge ${monitor.active ? 'active' : 'inactive'}`, monitor.active ? '启用中' : '已停用');
    head.appendChild(badge);
    card.appendChild(head);

    const prices = el('div', 'card-prices');
    const lastWrap = el('div');
    lastWrap.appendChild(el('span', 'price-label', '当前价'));
    lastWrap.appendChild(el('div', 'last-price', formatMoney(monitor.last_price, monitor.currency)));
    const targetWrap = el('div');
    targetWrap.appendChild(el('span', 'price-label', '目标价'));
    targetWrap.appendChild(el('div', 'target-price', formatMoney(monitor.target_price, monitor.currency)));
    prices.appendChild(lastWrap);
    prices.appendChild(targetWrap);
    card.appendChild(prices);

    const cabinLine = el('div', 'card-meta');
    const cabinSpan = el('span', 'cabin-label', `舱位：${cabinLabel(monitor.cabin)}`);
    const checkedSpan = el('span', 'last-checked', monitor.last_checked_at
      ? `上次检查：${formatDateTime(monitor.last_checked_at)}`
      : '尚未检查');
    cabinLine.appendChild(cabinSpan);
    cabinLine.appendChild(checkedSpan);
    card.appendChild(cabinLine);

    if (monitor.check_error && monitor.check_error.message) {
      card.appendChild(el('div', 'check-error', `检查失败：${monitor.check_error.message}`));
    }

    const actions = el('div', 'card-actions');
    const actionsDef = [
      ['check-btn', '立即检查'],
      ['toggle-btn', monitor.active ? '停用' : '启用'],
      ['edit-btn', '编辑'],
      ['detail-btn', '详情'],
      ['delete-btn', '删除'],
    ];
    for (const [className, label] of actionsDef) {
      const btn = el('button', className, label);
      btn.type = 'button';
      btn.dataset.monitorId = String(monitor.id);
      actions.appendChild(btn);
    }
    card.appendChild(actions);
    return card;
  }

  function renderMonitorList() {
    const list = $('monitor-list');
    const emptyState = $('empty-state');
    list.textContent = '';
    if (!state.monitors.length) {
      emptyState.classList.remove('hidden');
      return;
    }
    emptyState.classList.add('hidden');
    for (const monitor of state.monitors) {
      list.appendChild(renderMonitorCard(monitor));
    }
  }

  async function loadMonitors() {
    try {
      const monitors = await request('GET', '/api/monitors');
      state.monitors = Array.isArray(monitors) ? monitors : [];
      renderMonitorList();
    } catch (error) {
      showToast(error.message, true);
    }
  }

  function openModal(monitor) {
    $('form-error').classList.add('hidden');
    $('form-error').textContent = '';
    if (monitor) {
      $('form-title').textContent = '编辑监控';
      $('monitor-id-input').value = String(monitor.id);
      $('origin-input').value = monitor.origin || '';
      $('destination-input').value = monitor.destination || '';
      $('depart-date-input').value = monitor.depart_date || '';
      $('cabin-select').value = monitor.cabin || 'economy';
      $('target-price-input').value = monitor.target_price ?? '';
      $('interval-input').value = monitor.interval_minutes ?? 30;
      $('webhook-input').value = monitor.webhook_url || '';
      $('check-now-checkbox').checked = false;
    } else {
      $('form-title').textContent = '新建监控';
      $('monitor-form').reset();
      $('monitor-id-input').value = '';
      $('interval-input').value = '30';
      $('cabin-select').value = 'economy';
      $('check-now-checkbox').checked = true;
    }
    $('monitor-modal').classList.remove('hidden');
  }

  function closeModal() {
    $('monitor-modal').classList.add('hidden');
    $('form-error').classList.add('hidden');
    $('form-error').textContent = '';
  }

  function setFormError(message) {
    const errorEl = $('form-error');
    errorEl.textContent = message;
    errorEl.classList.remove('hidden');
  }

  function readForm() {
    return {
      origin: $('origin-input').value.trim().toUpperCase(),
      destination: $('destination-input').value.trim().toUpperCase(),
      depart_date: $('depart-date-input').value,
      cabin: $('cabin-select').value,
      target_price: $('target-price-input').value,
      interval_minutes: $('interval-input').value,
      webhook_url: $('webhook-input').value.trim(),
      check_now: $('check-now-checkbox').checked,
    };
  }

  function validateForm(values) {
    if (!/^[A-Z]{3}$/.test(values.origin)) return '出发地必须为 3 位大写字母机场三字码';
    if (!/^[A-Z]{3}$/.test(values.destination)) return '目的地必须为 3 位大写字母机场三字码';
    if (values.origin === values.destination) return '出发地与目的地不能相同';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.depart_date)) return '请选择出发日期';
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (values.depart_date < todayKey) return '出发日期不能早于今天';
    const targetPrice = Number(values.target_price);
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) return '目标价必须为大于 0 的数字';
    const interval = Number(values.interval_minutes);
    if (!Number.isInteger(interval) || interval < 1) return '检查间隔必须为大于等于 1 的整数';
    if (values.webhook_url) {
      let parsed;
      try {
        parsed = new URL(values.webhook_url);
      } catch {
        return 'Webhook 地址格式不正确';
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Webhook 仅支持 http/https 协议';
    }
    return '';
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
    const values = readForm();
    const validationMessage = validateForm(values);
    if (validationMessage) {
      setFormError(validationMessage);
      return;
    }
    const monitorId = $('monitor-id-input').value;
    const payload = {
      origin: values.origin,
      destination: values.destination,
      depart_date: values.depart_date,
      cabin: values.cabin,
      target_price: Number(values.target_price),
      interval_minutes: Number(values.interval_minutes),
      webhook_url: values.webhook_url || null,
    };
    const saveBtn = $('save-btn');
    saveBtn.disabled = true;
    try {
      if (monitorId) {
        await request('PATCH', `/api/monitors/${monitorId}`, payload);
        showToast('监控已更新');
      } else {
        payload.check_now = values.check_now;
        const created = await request('POST', '/api/monitors', payload);
        if (created && created.check_error) {
          showToast(`已创建，但首次检查失败：${created.check_error.message}`, true);
        } else {
          showToast('监控已创建');
        }
      }
      closeModal();
      await loadMonitors();
      if (state.currentDetailId) await loadDetail(state.currentDetailId);
    } catch (error) {
      setFormError(error.message);
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function handleCheck(monitorId, button) {
    if (button) button.disabled = true;
    try {
      const result = await request('POST', `/api/monitors/${monitorId}/check`);
      const price = result && result.snapshot ? result.snapshot.price : null;
      if (result && result.alert) {
        showToast(`已检查，当前价 ${price}，已触发低价提醒`);
      } else {
        showToast(`已检查，当前价 ${price}`);
      }
      await loadMonitors();
      if (state.currentDetailId === monitorId) await loadDetail(monitorId);
    } catch (error) {
      showToast(error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function handleToggle(monitorId) {
    const monitor = state.monitors.find((item) => item.id === monitorId);
    if (!monitor) return;
    try {
      await request('PATCH', `/api/monitors/${monitorId}`, { active: monitor.active ? 0 : 1 });
      showToast(monitor.active ? '已停用监控' : '已启用监控');
      await loadMonitors();
      if (state.currentDetailId === monitorId) await loadDetail(monitorId);
    } catch (error) {
      showToast(error.message, true);
    }
  }

  async function handleDelete(monitorId) {
    if (!window.confirm('确定要删除该监控任务吗？相关历史与提醒记录将一并清除。')) return;
    try {
      await request('DELETE', `/api/monitors/${monitorId}`);
      showToast('监控已删除');
      if (state.currentDetailId === monitorId) closeDetail();
      await loadMonitors();
    } catch (error) {
      showToast(error.message, true);
    }
  }

  async function handleEdit(monitorId) {
    try {
      const monitor = await request('GET', `/api/monitors/${monitorId}`);
      openModal(monitor);
    } catch (error) {
      showToast(error.message, true);
    }
  }

  function renderChart(snapshots) {
    const container = $('price-chart');
    container.textContent = '';
    if (!snapshots || !snapshots.length) {
      container.appendChild(el('div', 'chart-placeholder', '暂无价格数据'));
      return;
    }
    const NS = 'http://www.w3.org/2000/svg';
    const width = 640;
    const height = 200;
    const padding = 32;
    const prices = snapshots.map((item) => item.price);
    const maxPrice = Math.max(...prices);
    const minPrice = Math.min(...prices);
    const span = maxPrice - minPrice || 1;
    const stepX = snapshots.length > 1 ? (width - padding * 2) / (snapshots.length - 1) : 0;
    const points = snapshots.map((item, index) => {
      const x = padding + index * stepX;
      const y = height - padding - ((item.price - minPrice) / span) * (height - padding * 2);
      return { x, y, price: item.price };
    });

    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '价格走势图');

    const polyline = document.createElementNS(NS, 'polyline');
    polyline.setAttribute('fill', 'none');
    polyline.setAttribute('stroke', '#2563eb');
    polyline.setAttribute('stroke-width', '2');
    polyline.setAttribute('points', points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
    svg.appendChild(polyline);

    for (const point of points) {
      const circle = document.createElementNS(NS, 'circle');
      circle.setAttribute('cx', point.x.toFixed(1));
      circle.setAttribute('cy', point.y.toFixed(1));
      circle.setAttribute('r', '3');
      circle.setAttribute('fill', '#2563eb');
      svg.appendChild(circle);
    }

    const labels = [
      { text: `最高 ${maxPrice}`, x: padding, y: 14 },
      { text: `最低 ${minPrice}`, x: padding, y: height - 6 },
      { text: `最新 ${prices[prices.length - 1]}`, x: width - padding, y: 14, anchor: 'end' },
    ];
    for (const label of labels) {
      const text = document.createElementNS(NS, 'text');
      text.setAttribute('x', String(label.x));
      text.setAttribute('y', String(label.y));
      text.setAttribute('font-size', '12');
      text.setAttribute('fill', '#6b7280');
      if (label.anchor) text.setAttribute('text-anchor', label.anchor);
      text.textContent = label.text;
      svg.appendChild(text);
    }
    container.appendChild(svg);
  }

  function renderHistory(snapshots) {
    const tbody = $('history-tbody');
    tbody.textContent = '';
    if (!snapshots || !snapshots.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      cell.textContent = '暂无历史记录';
      row.appendChild(cell);
      tbody.appendChild(row);
      return;
    }
    const ordered = [...snapshots].reverse();
    for (const snapshot of ordered) {
      const row = document.createElement('tr');
      const cells = [
        formatDateTime(snapshot.captured_at),
        snapshot.airline,
        snapshot.flight_no,
        String(snapshot.price),
      ];
      for (const text of cells) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.appendChild(cell);
      }
      tbody.appendChild(row);
    }
  }

  function renderAlerts(alerts) {
    const list = $('alert-list');
    list.textContent = '';
    if (!alerts || !alerts.length) {
      const item = el('li', 'alert-item', '暂无提醒记录');
      list.appendChild(item);
      return;
    }
    for (const alert of alerts) {
      const item = el('li', 'alert-item');
      item.appendChild(el('div', 'alert-message', alert.message));
      item.appendChild(el('div', 'alert-meta', `${formatDateTime(alert.triggered_at)} · ${alert.notified ? '已通知' : '通知失败'}`));
      list.appendChild(item);
    }
  }

  function closeDetail() {
    state.currentDetailId = null;
    $('detail-panel').classList.add('hidden');
  }

  async function loadDetail(monitorId) {
    const errorEl = $('detail-error');
    errorEl.classList.add('hidden');
    errorEl.textContent = '';
    try {
      const monitor = await request('GET', `/api/monitors/${monitorId}`);
      state.currentDetailId = monitorId;
      $('detail-panel').classList.remove('hidden');
      $('detail-route').textContent = `${monitor.origin} → ${monitor.destination}`;
      $('detail-meta').textContent = `${monitor.depart_date} · ${cabinLabel(monitor.cabin)} · 每 ${monitor.interval_minutes} 分钟检查 · ${monitor.active ? '启用中' : '已停用'}`;
      $('detail-current-price').textContent = formatMoney(monitor.last_price, monitor.currency);
      $('detail-target-price').textContent = formatMoney(monitor.target_price, monitor.currency);
      renderChart(monitor.snapshots || []);
      renderHistory(monitor.snapshots || []);
      renderAlerts(monitor.alerts || []);
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.classList.remove('hidden');
      showToast(error.message, true);
    }
  }

  function bindEvents() {
    $('new-monitor-btn').addEventListener('click', () => openModal(null));
    $('cancel-btn').addEventListener('click', closeModal);
    $('monitor-form').addEventListener('submit', handleFormSubmit);
    $('detail-close-btn').addEventListener('click', closeDetail);

    $('detail-check-btn').addEventListener('click', (event) => {
      if (state.currentDetailId) handleCheck(state.currentDetailId, event.currentTarget);
    });
    $('detail-edit-btn').addEventListener('click', () => {
      if (state.currentDetailId) handleEdit(state.currentDetailId);
    });

    $('monitor-list').addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      const card = button.closest('[data-monitor-id]');
      const monitorId = Number(button.dataset.monitorId || (card && card.dataset.monitorId));
      if (!monitorId) return;
      if (button.classList.contains('check-btn')) handleCheck(monitorId, button);
      else if (button.classList.contains('toggle-btn')) handleToggle(monitorId);
      else if (button.classList.contains('edit-btn')) handleEdit(monitorId);
      else if (button.classList.contains('detail-btn')) loadDetail(monitorId);
      else if (button.classList.contains('delete-btn')) handleDelete(monitorId);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    loadMonitors();
  });
})();
