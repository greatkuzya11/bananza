(function () {
  'use strict';

  const state = {
    ready: false,
    uiReady: false,
    featuresLoaded: false,
    features: {
      voice_notes_enabled: false,
      auto_transcribe_on_send: false,
      voice_note_ui_mode: 'compact',
      video_notes_enabled: true,
      video_note_default_shape_id: 'banana-fat',
      video_note_transcription_mode: 'manual',
      video_note_transcription_provider: 'voice',
      video_note_max_duration_ms: 30000,
    },
    admin: {
      settings: null,
      options: null,
      contextConvertBots: [],
      loading: false,
    },
    recorder: {
      holdTimer: null,
      holdDelayMs: 280,
      pointerId: null,
      startPromise: null,
      recording: false,
      suppressNextClick: false,
      startAt: 0,
      stream: null,
      audioContext: null,
      source: null,
      processor: null,
      sink: null,
      chunks: [],
      timerId: null,
      sampleRate: 16000,
      uploading: false,
      prepared: false,
      preparePromise: null,
    },
    playback: {
      activeAudio: null,
      activeButton: null,
      voiceSeekRows: new Set(),
    },
  };

  const hooks = window.BananzaVoiceHooks = window.BananzaVoiceHooks || {};
  const VOICE_PROGRESS_STROKE_WIDTH = 3;
  const VOICE_PROGRESS_HIT_RADIUS = 14;

  function safeVibrate(pattern) {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
    const activation = navigator.userActivation;
    if (activation && !activation.hasBeenActive) return false;
    try {
      return navigator.vibrate(pattern);
    } catch (e) {
      return false;
    }
  }

  Object.assign(hooks, {
    closeAll: () => hideVoiceAdminModal({ immediate: true }),
    decorateMessageRow: (row, msg) => decorateMessageRow(row, msg),
    handleWSMessage: (msg) => handleWSMessage(msg),
    onSettingsOpened: () => syncAdminEntryVisibility(),
    refreshComposerState: () => syncSendButtonState(),
    canUseGesture: () => canUseVoiceGesture(),
    prepareExternalRecording: () => prepareRecording(),
    cancelPreparedRecording: () => cancelPreparedRecording(),
    startExternalRecording: () => startRecording(),
    stopExternalRecording: () => stopRecordingAndSend(),
    cancelExternalRecording: () => cancelActiveRecording(),
    isRecording: () => Boolean(state.recorder.recording),
    isUploading: () => Boolean(state.recorder.uploading),
    getFeatures: () => ({ ...state.features, __loaded: Boolean(state.featuresLoaded) }),
    setRecorderMessage: (text, kind) => setRecorderMessage(text, kind),
    hideRecorderBar: () => hideRecorderBar(),
    formatDurationMs: (durationMs) => formatDurationMs(durationMs),
  });

  function getBridge() {
    return window.BananzaAppBridge || null;
  }

  function t(key, params = {}) {
    return getBridge()?.t?.(key, params) || window.BananzaI18n?.t?.(key, params) || String(key || '');
  }

  function tx(text, params = {}) {
    return getBridge()?.tx?.(text, params) || window.BananzaI18n?.text?.(text, params) || String(text == null ? '' : text);
  }

  function applyLocalizedDom(root = document) {
    getBridge()?.applyLocalizedDom?.(root);
    window.BananzaI18n?.applyStaticDom?.(root);
  }

  function getDom() {
    return getBridge()?.getDom?.() || {};
  }

  function currentUser() {
    return getBridge()?.getCurrentUser?.() || null;
  }

  function currentMicrophoneMode() {
    const mode = String(getBridge()?.getMicrophoneMode?.() || 'voice_message');
    return mode === 'dictation' ? 'dictation' : 'voice_message';
  }

  function isDictationMode() {
    return currentMicrophoneMode() === 'dictation';
  }

  function isAdmin() {
    return Boolean(currentUser()?.is_admin);
  }

  function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }

  function formatDurationMs(durationMs) {
    if (!durationMs || durationMs < 1) return '0:00';
    const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function sanitizeIdPart(value) {
    return String(value || 'voice-note').replace(/[^a-zA-Z0-9_-]+/g, '-');
  }

  function parseRadiusValue(value) {
    const firstPart = String(value || '0').trim().split(/\s+/)[0] || '0';
    const parsed = Number.parseFloat(firstPart);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function buildRoundedRectPath(width, height, radii = {}, inset = 0) {
    const safeWidth = Math.max(1, Number(width) || 0);
    const safeHeight = Math.max(1, Number(height) || 0);
    const left = inset;
    const top = inset;
    const right = Math.max(left, safeWidth - inset);
    const bottom = Math.max(top, safeHeight - inset);
    const maxRadius = Math.max(0, Math.min(right - left, bottom - top) / 2);
    const topLeft = clamp(Number(radii.topLeft || 0) - inset, 0, maxRadius);
    const topRight = clamp(Number(radii.topRight || 0) - inset, 0, maxRadius);
    const bottomRight = clamp(Number(radii.bottomRight || 0) - inset, 0, maxRadius);
    const bottomLeft = clamp(Number(radii.bottomLeft || 0) - inset, 0, maxRadius);
    const commands = [
      `M ${left + topLeft} ${top}`,
      `H ${right - topRight}`,
    ];

    if (topRight > 0) commands.push(`A ${topRight} ${topRight} 0 0 1 ${right} ${top + topRight}`);
    else commands.push(`L ${right} ${top}`);

    commands.push(`V ${bottom - bottomRight}`);
    if (bottomRight > 0) commands.push(`A ${bottomRight} ${bottomRight} 0 0 1 ${right - bottomRight} ${bottom}`);
    else commands.push(`L ${right} ${bottom}`);

    commands.push(`H ${left + bottomLeft}`);
    if (bottomLeft > 0) commands.push(`A ${bottomLeft} ${bottomLeft} 0 0 1 ${left} ${bottom - bottomLeft}`);
    else commands.push(`L ${left} ${bottom}`);

    commands.push(`V ${top + topLeft}`);
    if (topLeft > 0) commands.push(`A ${topLeft} ${topLeft} 0 0 1 ${left + topLeft} ${top}`);
    else commands.push(`L ${left} ${top}`);

    commands.push('Z');
    return commands.join(' ');
  }

  function resolveVoiceProgressController(row) {
    if (!row) return null;
    if (!row.__voiceProgress) {
      row.__voiceProgress = {
        gradientId: `voice-note-progress-${sanitizeIdPart(row.dataset.msgId || row.dataset.clientId || 'local')}`,
        audio: null,
        bubble: null,
        shell: null,
        svg: null,
        track: null,
        fill: null,
        press: null,
        hit: null,
        observer: null,
        observedBubble: null,
        cleanupAudio: null,
        cleanupSeek: null,
        frameId: 0,
        pathLength: 0,
        completed: Boolean(
          row.__voiceMessage?.playback_completed
          || row.__messageData?.voice_playback_completed
          || getBridge()?.isMediaPlaybackCompleted?.(
            row.__messageData || row.__voiceMessage || row.__voiceBootstrap || {},
            'voice-note-audio'
          )
        ),
      };
    }
    return row.__voiceProgress;
  }

  function setVoicePlaybackCompleted(row, completed) {
    if (!row) return;
    const controller = resolveVoiceProgressController(row);
    if (controller) controller.completed = Boolean(completed);
    if (row.__voiceMessage) row.__voiceMessage.playback_completed = Boolean(completed);
    if (row.__messageData) row.__messageData.voice_playback_completed = Boolean(completed);
    if (row.__voiceBootstrap) row.__voiceBootstrap.playback_completed = Boolean(completed);
    getBridge()?.setMediaPlaybackCompleted?.(
      row.__messageData || row.__voiceMessage || row.__voiceBootstrap || {},
      'voice-note-audio',
      Boolean(completed)
    );
  }

  function stopVoiceProgressLoop(row) {
    const controller = row?.__voiceProgress;
    if (!controller?.frameId) return;
    window.cancelAnimationFrame(controller.frameId);
    controller.frameId = 0;
  }

  function teardownVoiceProgress(row) {
    const controller = row?.__voiceProgress;
    if (!controller) return;
    state.playback.voiceSeekRows.delete(row);
    stopVoiceProgressLoop(row);
    if (typeof controller.cleanupAudio === 'function') {
      controller.cleanupAudio();
      controller.cleanupAudio = null;
    }
    if (typeof controller.cleanupSeek === 'function') {
      controller.cleanupSeek();
      controller.cleanupSeek = null;
    }
    if (controller.observer) {
      if (controller.observedBubble) {
        try {
          controller.observer.unobserve(controller.observedBubble);
        } catch {}
      }
      controller.observer.disconnect();
    }
    controller.observer = null;
    controller.observedBubble = null;
    controller.audio = null;
    controller.pathLength = 0;
    if (controller.shell?.parentNode) controller.shell.parentNode.removeChild(controller.shell);
    row.classList.remove('voice-note-playing', 'voice-note-progress-pressed');
    delete row.__voiceProgress;
  }

  function ensureVoiceProgressShell(row, bubble) {
    if (!row || !bubble) return null;
    const controller = resolveVoiceProgressController(row);
    if (!controller) return null;

    if (controller.shell?.parentNode && controller.bubble !== bubble) {
      if (typeof controller.cleanupSeek === 'function') {
        controller.cleanupSeek();
        controller.cleanupSeek = null;
      }
      controller.shell.parentNode.removeChild(controller.shell);
      controller.shell = null;
      controller.svg = null;
      controller.track = null;
      controller.fill = null;
      controller.press = null;
      controller.hit = null;
    }

    if (!controller.shell) {
      const shell = document.createElement('div');
      shell.className = 'voice-note-progress-shell';
      shell.setAttribute('aria-hidden', 'true');
      shell.innerHTML = `
        <svg class="voice-note-progress" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="${escapeHtml(controller.gradientId)}" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" style="stop-color: var(--accent);"></stop>
              <stop offset="55%" style="stop-color: var(--link, var(--accent));"></stop>
              <stop offset="100%" style="stop-color: color-mix(in srgb, var(--accent) 64%, #ffffff 36%);"></stop>
            </linearGradient>
          </defs>
          <path class="voice-note-progress-track"></path>
          <path class="voice-note-progress-fill" stroke="url(#${escapeHtml(controller.gradientId)})"></path>
          <path class="voice-note-progress-press"></path>
          <path class="voice-note-progress-hit"></path>
        </svg>
      `;
      bubble.insertBefore(shell, bubble.firstChild);
      controller.shell = shell;
      controller.svg = shell.querySelector('.voice-note-progress');
      controller.track = shell.querySelector('.voice-note-progress-track');
      controller.fill = shell.querySelector('.voice-note-progress-fill');
      controller.press = shell.querySelector('.voice-note-progress-press');
      controller.hit = shell.querySelector('.voice-note-progress-hit');
    } else if (bubble.firstChild !== controller.shell) {
      bubble.insertBefore(controller.shell, bubble.firstChild);
    }

    controller.bubble = bubble;
    if (!controller.observer && typeof ResizeObserver === 'function') {
      controller.observer = new ResizeObserver(() => {
        if (!row.isConnected) {
          teardownVoiceProgress(row);
          return;
        }
        refreshVoiceProgressShape(row);
        refreshVoiceProgressUi(row);
      });
    }
    if (controller.observer && controller.observedBubble !== bubble) {
      if (controller.observedBubble) {
        try {
          controller.observer.unobserve(controller.observedBubble);
        } catch {}
      }
      controller.observer.observe(bubble);
      controller.observedBubble = bubble;
    }
    return controller;
  }

  function refreshVoiceProgressShape(row) {
    const controller = row?.__voiceProgress;
    const bubble = controller?.bubble;
    if (!controller || !bubble || !controller.svg || !controller.track || !controller.fill) return;

    const rect = bubble.getBoundingClientRect();
    const width = Number(rect.width || 0);
    const height = Number(rect.height || 0);
    if (!(width > 0 && height > 0)) return;

    const styles = window.getComputedStyle(bubble);
    const path = buildRoundedRectPath(width, height, {
      topLeft: parseRadiusValue(styles.borderTopLeftRadius),
      topRight: parseRadiusValue(styles.borderTopRightRadius),
      bottomRight: parseRadiusValue(styles.borderBottomRightRadius),
      bottomLeft: parseRadiusValue(styles.borderBottomLeftRadius),
    }, VOICE_PROGRESS_STROKE_WIDTH / 2 + 0.5);

    controller.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    controller.track.setAttribute('d', path);
    controller.fill.setAttribute('d', path);
    controller.press?.setAttribute('d', path);
    controller.hit?.setAttribute('d', path);

    try {
      controller.pathLength = controller.fill.getTotalLength();
      controller.fill.dataset.pathLength = String(controller.pathLength);
      if (controller.hit) controller.hit.dataset.pathLength = String(controller.pathLength);
    } catch {
      controller.pathLength = 0;
      delete controller.fill.dataset.pathLength;
      if (controller.hit) delete controller.hit.dataset.pathLength;
    }
  }

  function getVoicePlaybackDurationSeconds(row, audio) {
    const message = row?.__voiceMessage || row?.__messageData || {};
    const declaredDurationMs = Number(message.voice_duration_ms || message.media_note_duration_ms || 0);
    const metadataDuration = Number(audio?.duration || 0);
    const declaredDuration = declaredDurationMs > 0 ? declaredDurationMs / 1000 : 0;
    return Math.max(
      Number.isFinite(metadataDuration) ? metadataDuration : 0,
      Number.isFinite(declaredDuration) ? declaredDuration : 0
    );
  }

  function refreshVoiceProgressUi(row) {
    const controller = row?.__voiceProgress;
    const audio = controller?.audio;
    const fill = controller?.fill;
    if (!controller || !fill) return;

    let pathLength = Number(controller.pathLength || fill.dataset.pathLength || 0);
    if (!pathLength) {
      try {
        pathLength = fill.getTotalLength();
        controller.pathLength = pathLength;
        fill.dataset.pathLength = String(pathLength);
      } catch {
        pathLength = 0;
      }
    }
    if (!pathLength) return;

    if (!audio) {
      fill.setAttribute('stroke-dasharray', `0 ${pathLength * 2}`);
      fill.setAttribute('stroke-dashoffset', '0');
      fill.style.opacity = '.02';
      row.classList.remove('voice-note-playing');
      return;
    }

    const message = row.__voiceMessage || row.__messageData || {};
    const persistedPlaybackCompleted = Boolean(
      getBridge()?.isMediaPlaybackCompleted?.(row.__messageData || message, 'voice-note-audio')
    );
    const playbackCompleted = Boolean(
      controller.completed
      || persistedPlaybackCompleted
      || message.playback_completed
      || row.__messageData?.voice_playback_completed
    );
    const duration = getVoicePlaybackDurationSeconds(row, audio);
    const isPlaying = Boolean(audio && !audio.paused && !audio.ended);
    let progress = playbackCompleted && !isPlaying
      ? 1
      : duration > 0
        ? clamp((Number(audio.currentTime || 0) / duration), 0, 1)
        : (audio.ended ? 1 : 0);
    const filledLength = clamp(progress * pathLength, 0, pathLength);
    fill.setAttribute('stroke-dasharray', `${filledLength} ${pathLength * 2}`);
    fill.setAttribute('stroke-dashoffset', '0');
    fill.style.opacity = progress > 0 ? '1' : '.02';
    row.classList.toggle('voice-note-playing', isPlaying);
  }

  function startVoiceProgressLoop(row) {
    const controller = row?.__voiceProgress;
    if (!row || !controller || controller.frameId) return;
    const tick = () => {
      if (!row.isConnected) {
        teardownVoiceProgress(row);
        return;
      }
      refreshVoiceProgressUi(row);
      const activeAudio = row.__voiceProgress?.audio;
      if (activeAudio && !activeAudio.paused && !activeAudio.ended) {
        controller.frameId = window.requestAnimationFrame(tick);
        return;
      }
      controller.frameId = 0;
    };
    controller.frameId = window.requestAnimationFrame(tick);
  }

  function resolveVoiceSeekProgress(controller, event) {
    const hit = resolveVoiceSeekHit(controller, event);
    return hit ? hit.progress : null;
  }

  function resolveVoiceSeekHit(controller, event) {
    const path = controller?.hit || controller?.fill;
    const svg = controller?.svg;
    if (!path || !svg || typeof path.getPointAtLength !== 'function') return null;
    let pathLength = Number(controller.pathLength || path.dataset.pathLength || 0);
    if (!(pathLength > 0)) {
      try {
        pathLength = path.getTotalLength();
        controller.pathLength = pathLength;
      } catch {
        pathLength = 0;
      }
    }
    if (!(pathLength > 0)) return null;

    const rect = svg.getBoundingClientRect();
    const width = Number(rect.width || 0);
    const height = Number(rect.height || 0);
    const viewBox = svg.viewBox?.baseVal;
    const fallbackViewBox = String(svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const viewBoxX = Number.isFinite(viewBox?.x) ? viewBox.x : (fallbackViewBox[0] || 0);
    const viewBoxY = Number.isFinite(viewBox?.y) ? viewBox.y : (fallbackViewBox[1] || 0);
    const viewBoxWidth = Number.isFinite(viewBox?.width) && viewBox.width > 0 ? viewBox.width : (fallbackViewBox[2] || 0);
    const viewBoxHeight = Number.isFinite(viewBox?.height) && viewBox.height > 0 ? viewBox.height : (fallbackViewBox[3] || 0);
    if (!(width > 0 && height > 0 && viewBoxWidth > 0 && viewBoxHeight > 0)) return null;

    const pointerX = Number(event.clientX || 0);
    const pointerY = Number(event.clientY || 0);
    const localX = viewBoxX + ((pointerX - rect.left) / width) * viewBoxWidth;
    const localY = viewBoxY + ((pointerY - rect.top) / height) * viewBoxHeight;

    let bestLength = 0;
    let bestDistanceSq = Infinity;
    const samples = Math.max(48, Math.min(240, Math.ceil(pathLength / 3)));
    for (let index = 0; index <= samples; index += 1) {
      const length = (pathLength * index) / samples;
      let point = null;
      try {
        point = path.getPointAtLength(length);
      } catch {
        return null;
      }
      const dx = Number(point.x || 0) - localX;
      const dy = Number(point.y || 0) - localY;
      const distanceSq = (dx * dx) + (dy * dy);
      if (distanceSq < bestDistanceSq) {
        bestDistanceSq = distanceSq;
        bestLength = length;
      }
    }
    const scaleX = width / viewBoxWidth;
    const scaleY = height / viewBoxHeight;
    const distancePx = Math.sqrt(bestDistanceSq) * Math.max(scaleX, scaleY);
    return {
      progress: clamp(bestLength / pathLength, 0, 1),
      distancePx,
    };
  }

  function seekVoiceProgress(row, event) {
    const controller = row?.__voiceProgress;
    const audio = controller?.audio;
    if (!row || !controller || !audio) return;
    const duration = getVoicePlaybackDurationSeconds(row, audio);
    if (!(duration > 0)) return;

    const progress = resolveVoiceSeekProgress(controller, event);
    if (progress == null) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();

    const targetTime = clamp(progress * duration, 0, Math.max(0, duration - 0.02));
    setVoicePlaybackCompleted(row, false);
    try {
      audio.currentTime = targetTime;
    } catch {}
    refreshVoiceProgressUi(row);
    if (!audio.paused && !audio.ended) startVoiceProgressLoop(row);
  }

  function shouldSkipVoiceContourGlobalSeek(event) {
    const target = event?.target;
    if (!(target instanceof Element)) return false;
    if (target.closest('.voice-note-progress-hit')) return true;
    if (!target.closest('.voice-note-row .msg-bubble')) return true;
    return Boolean(target.closest(
      'button, a, input, textarea, select, label, audio, video, .msg-reply, .reaction-badge, .msg-file, .link-preview, .msg-group-avatar'
    ));
  }

  function isPointerNearVoiceProgressRect(controller, event) {
    const rect = controller?.svg?.getBoundingClientRect?.();
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
    const x = Number(event.clientX || 0);
    const y = Number(event.clientY || 0);
    const pad = VOICE_PROGRESS_HIT_RADIUS + 2;
    if (x < rect.left - pad || x > rect.right + pad || y < rect.top - pad || y > rect.bottom + pad) return false;
    const edgeDistance = Math.min(
      Math.abs(x - rect.left),
      Math.abs(x - rect.right),
      Math.abs(y - rect.top),
      Math.abs(y - rect.bottom)
    );
    return edgeDistance <= pad;
  }

  function getVoiceSeekCandidateRows() {
    const rows = [];
    state.playback.voiceSeekRows.forEach((row) => {
      if (!row?.isConnected) {
        state.playback.voiceSeekRows.delete(row);
        return;
      }
      rows.push(row);
    });
    return rows;
  }

  function handleVoiceContourPointerCapture(event) {
    if (event.button != null && event.button !== 0) return;
    if (shouldSkipVoiceContourGlobalSeek(event)) return;

    let best = null;
    getVoiceSeekCandidateRows().forEach((row) => {
      const controller = row.__voiceProgress;
      if (!controller?.audio || !controller.hit || !row.isConnected) return;
      const duration = getVoicePlaybackDurationSeconds(row, controller.audio);
      if (!(duration > 0)) return;
      if (!isPointerNearVoiceProgressRect(controller, event)) return;
      const hit = resolveVoiceSeekHit(controller, event);
      if (!hit || hit.distancePx > VOICE_PROGRESS_HIT_RADIUS) return;
      if (!best || hit.distancePx < best.hit.distancePx) {
        best = { row, hit };
      }
    });
    if (!best) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    best.row.classList.add('voice-note-progress-pressed');
    const clearPressed = () => best.row.classList.remove('voice-note-progress-pressed');
    document.addEventListener('pointerup', clearPressed, { once: true });
    document.addEventListener('pointercancel', clearPressed, { once: true });
    seekVoiceProgress(best.row, event);
  }

  function ensureVoiceContourGlobalSeek() {
    if (state.playback.voiceContourGlobalSeekBound) return;
    document.addEventListener('pointerdown', handleVoiceContourPointerCapture, true);
    state.playback.voiceContourGlobalSeekBound = true;
  }

  function bindVoiceSeekHit(row, controller) {
    if (!row || !controller?.hit || controller.cleanupSeek) return;
    const clearPressed = () => row.classList.remove('voice-note-progress-pressed');
    const onSeekPointer = (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      row.classList.add('voice-note-progress-pressed');
      try {
        if (Number.isFinite(event.pointerId) && typeof controller.hit.setPointerCapture === 'function') {
          controller.hit.setPointerCapture(event.pointerId);
        }
      } catch {}
      seekVoiceProgress(row, event);
    };
    controller.hit.addEventListener('pointerdown', onSeekPointer);
    controller.hit.addEventListener('pointerup', clearPressed);
    controller.hit.addEventListener('pointercancel', clearPressed);
    controller.hit.addEventListener('lostpointercapture', clearPressed);
    controller.cleanupSeek = () => {
      controller.hit?.removeEventListener('pointerdown', onSeekPointer);
      controller.hit?.removeEventListener('pointerup', clearPressed);
      controller.hit?.removeEventListener('pointercancel', clearPressed);
      controller.hit?.removeEventListener('lostpointercapture', clearPressed);
      clearPressed();
    };
  }

  function bindVoiceProgress(row, bubble, audio) {
    if (!row || !bubble) return;
    if (!audio) {
      teardownVoiceProgress(row);
      return;
    }

    const controller = ensureVoiceProgressShell(row, bubble);
    if (!controller) return;
    state.playback.voiceSeekRows.add(row);
    ensureVoiceContourGlobalSeek();
    bindVoiceSeekHit(row, controller);
    if (controller.audio === audio) {
      refreshVoiceProgressShape(row);
      refreshVoiceProgressUi(row);
      if (!audio.paused && !audio.ended) startVoiceProgressLoop(row);
      return;
    }

    if (typeof controller.cleanupAudio === 'function') {
      controller.cleanupAudio();
      controller.cleanupAudio = null;
    }
    if (typeof controller.cleanupSeek === 'function') {
      controller.cleanupSeek();
      controller.cleanupSeek = null;
    }
    stopVoiceProgressLoop(row);
    controller.audio = audio;
    bindVoiceSeekHit(row, controller);

    const syncUi = () => {
      refreshVoiceProgressShape(row);
      refreshVoiceProgressUi(row);
    };
    const onTimeUpdate = () => refreshVoiceProgressUi(row);
    const onPlay = () => {
      setVoicePlaybackCompleted(row, false);
      row.classList.add('voice-note-playing');
      startVoiceProgressLoop(row);
      syncUi();
    };
    const onPause = () => {
      if (audio.ended) {
        setVoicePlaybackCompleted(row, true);
      }
      row.classList.remove('voice-note-playing');
      stopVoiceProgressLoop(row);
      syncUi();
    };
    const onSeeking = () => {
      setVoicePlaybackCompleted(row, false);
      refreshVoiceProgressUi(row);
    };
    const onEnded = () => {
      setVoicePlaybackCompleted(row, true);
      row.classList.remove('voice-note-playing');
      stopVoiceProgressLoop(row);
      syncUi();
    };

    audio.addEventListener('loadedmetadata', syncUi);
    audio.addEventListener('durationchange', syncUi);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('seeking', onSeeking);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);

    controller.cleanupAudio = () => {
      audio.removeEventListener('loadedmetadata', syncUi);
      audio.removeEventListener('durationchange', syncUi);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('seeking', onSeeking);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      if (typeof controller.cleanupSeek === 'function') {
        controller.cleanupSeek();
        controller.cleanupSeek = null;
      }
      if (controller.audio === audio) controller.audio = null;
    };

    syncUi();
    if (!audio.paused && !audio.ended) startVoiceProgressLoop(row);
  }

  async function ensureReady() {
    if (state.ready || !getBridge()) return;
    ensureVoiceUi();
    attachRecorderEvents();
    await refreshPublicFeatures();
    refreshVisibleVoiceRows();
    syncAdminEntryVisibility();
    state.ready = true;
  }

  function ensureVoiceUi() {
    if (state.uiReady) return;

    const settingsAdminPanel = document.getElementById('settingsAdminPanel');
    if (settingsAdminPanel && !document.getElementById('settingsVoicePanel')) {
      const btn = document.createElement('button');
      btn.id = 'settingsVoicePanel';
      btn.className = 'settings-item hidden';
      btn.textContent = `🎙️ ${t('Voice and transcription')}`;
      settingsAdminPanel.insertAdjacentElement('afterend', btn);
      applyLocalizedDom(btn);
      btn.addEventListener('click', openVoiceAdminModal);
    }

    if (!document.getElementById('voiceAdminModal')) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `
        <div id="voiceAdminModal" class="modal hidden">
          <div class="modal-content voice-admin-modal">
            <div class="modal-header">
              <h3>${t('Voice and transcription')}</h3>
              <button type="button" class="modal-close" id="voiceAdminClose" aria-label="${t('Close')}">×</button>
            </div>
            <div class="modal-body">
              <div class="settings-item settings-toggle-item">
                <span>${t('Enable voice messages')}</span>
                <label class="toggle-switch">
                  <input type="checkbox" id="voiceEnabledToggle">
                  <span class="toggle-slider"></span>
                </label>
              </div>
              <div class="settings-item settings-toggle-item">
                <span>${t('Transcribe right after recording')}</span>
                <label class="toggle-switch">
                  <input type="checkbox" id="voiceAutoTranscribeToggle">
                  <span class="toggle-slider"></span>
                </label>
              </div>
              <div class="settings-item settings-toggle-item">
                <span>${t('Retry with another model')}</span>
                <label class="toggle-switch">
                  <input type="checkbox" id="voiceFallbackToggle">
                  <span class="toggle-slider"></span>
                </label>
              </div>
              <div id="voiceFallbackField" class="field-group hidden">
                <label for="voiceFallbackModel">${t('Fallback model')}</label>
                <select id="voiceFallbackModel" class="modal-input"></select>
                <div class="voice-form-hint">${t('If transcription fails or returns no text, the audio is sent once to the selected provider. Cloud providers require an API key.')}</div>
              </div>
              <div class="settings-item settings-toggle-item">
                <span>${t('Use context bot')}</span>
                <label class="toggle-switch">
                  <input type="checkbox" id="voiceContextBotToggle">
                  <span class="toggle-slider"></span>
                </label>
              </div>
              <div class="field-group">
                <label>${t('Context convert bot')}</label>
                <select id="voiceContextBotSelect" class="modal-input"></select>
                <div id="voiceContextBotHint" class="voice-form-hint">${t('Selected bot will rewrite the raw transcript before it appears in dictation, voice messages, video note transcription, or call transcription that uses voice-message settings.')}</div>
              </div>

              <div class="field-group">
                <label>${t('Voice message interface')}</label>
                <select id="voiceNoteUiMode" class="modal-input"></select>
              </div>

              <div class="field-group">
                <label>${t('Active provider')}</label>
                <select id="voiceActiveProvider" class="modal-input"></select>
                <div id="voiceProviderHint" class="voice-form-hint">${t('Choose a provider. Its model appears in the block below.')}</div>
              </div>

              <div class="field-grid">
                <div class="field-group">
                  <label>${t('Minimum recording length, ms')}</label>
                  <input type="number" id="voiceMinRecordMs" class="modal-input" min="300" max="10000">
                </div>
                <div class="field-group">
                  <label>${t('Maximum recording length, ms')}</label>
                  <input type="number" id="voiceMaxRecordMs" class="modal-input" min="5000" max="600000">
                </div>
                <div class="field-group">
                  <label>${t('Transcription timeout, ms')}</label>
                  <input type="number" id="voiceTimeoutMs" class="modal-input" min="5000" max="300000">
                </div>
                <div class="field-group">
                  <label>${t('Queue concurrency')}</label>
                  <input type="number" id="voiceQueueConcurrency" class="modal-input" min="1" max="4">
                </div>
              </div>

              <div id="voiceProviderVosk" class="voice-provider-panel">
                <div class="field-group">
                  <label>Vosk helper URL</label>
                  <input type="text" id="voiceVoskHelperUrl" class="modal-input" placeholder="http://127.0.0.1:2700">
                </div>
                <div class="field-group">
                  <label>${t('Vosk model')}</label>
                  <select id="voiceVoskModel" class="modal-input"></select>
                </div>
                <div class="field-group">
                  <label>${t('Vosk model path (optional)')}</label>
                  <input type="text" id="voiceVoskModelPath" class="modal-input">
                </div>
              </div>

              <div id="voiceProviderWhisper" class="voice-provider-panel hidden">
                <div class="field-group">
                  <label>${t('Whisper helper URL')}</label>
                  <input type="text" id="voiceWhisperHelperUrl" class="modal-input" placeholder="http://127.0.0.1:2701">
                </div>
                <div class="field-group">
                  <label>${t('Whisper model')}</label>
                  <select id="voiceWhisperModel" class="modal-input"></select>
                </div>
                <div class="field-group">
                  <label>${t('Whisper models directory')}</label>
                  <input type="text" id="voiceWhisperModelsDir" class="modal-input" placeholder="/opt/bananza/whisper-models">
                  <div class="voice-form-hint">${t('The path must exist on the machine running whisper-server.')}</div>
                </div>
                <div class="field-group">
                  <label>${t('Language')}</label>
                  <input type="text" id="voiceWhisperLanguage" class="modal-input" placeholder="ru">
                </div>
              </div>

              <div id="voiceProviderOpenAI" class="voice-provider-panel">
                <div class="field-group">
                  <label>${t('OpenAI model')}</label>
                  <select id="voiceOpenAIModel" class="modal-input"></select>
                </div>
                <div class="field-group">
                  <label>${t('Language')}</label>
                  <input type="text" id="voiceOpenAILanguage" class="modal-input" placeholder="ru">
                </div>
                <div class="field-group">
                  <label>${t('OpenAI API key')}</label>
                  <input type="password" id="voiceOpenAIKey" class="modal-input" placeholder="${t('Enter a new key')}">
                  <div id="voiceOpenAIKeyState" class="voice-key-state"></div>
                </div>
                <div class="voice-inline-actions">
                  <button type="button" id="voiceReplaceKeyBtn" class="btn-sm voice-inline-btn">${t('Replace key')}</button>
                  <button type="button" id="voiceDeleteKeyBtn" class="btn-text voice-inline-danger">${t('Delete key')}</button>
                </div>
              </div>

              <div id="voiceProviderGrok" class="voice-provider-panel">
                <div class="field-group">
                  <label>${t('Grok model')}</label>
                  <select id="voiceGrokModel" class="modal-input"></select>
                </div>
                <div class="field-group">
                  <label>${t('Language')}</label>
                  <input type="text" id="voiceGrokLanguage" class="modal-input" placeholder="ru">
                </div>
                <div class="field-group">
                  <label>${t('Grok API key')}</label>
                  <input type="password" id="voiceGrokKey" class="modal-input" placeholder="${t('Enter a new key')}">
                  <div id="voiceGrokKeyState" class="voice-key-state"></div>
                </div>
                <div class="voice-inline-actions">
                  <button type="button" id="voiceReplaceGrokKeyBtn" class="btn-sm voice-inline-btn">${t('Replace key')}</button>
                  <button type="button" id="voiceDeleteGrokKeyBtn" class="btn-text voice-inline-danger">${t('Delete key')}</button>
                </div>
              </div>

              <div id="voiceProviderDeepSeek" class="voice-provider-panel hidden">
                <strong>${t('deepseekAsr.label')}</strong>
                <div class="voice-form-hint">${t('deepseekAsr.hint')}</div>
                <div id="voiceDeepSeekKeyState" class="voice-key-state"></div>
                <button type="button" id="voiceDeepSeekSettings" class="btn-sm voice-inline-btn">${t('deepseekAsr.openAiSettings')}</button>
              </div>

              <div class="voice-inline-actions voice-admin-actions">
                <div id="voiceSelectedModelMeta" class="voice-selected-model-meta"></div>
                <button type="button" id="voiceTestModelBtn" class="btn-sm voice-inline-btn">${t('Test model')}</button>
                <button type="button" id="voiceSaveSettingsBtn" class="btn-primary">${t('Save')}</button>
              </div>

              <div id="voiceAdminStatus" class="voice-admin-status hidden"></div>
              <div id="voiceLastTest" class="voice-last-test hidden"></div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(wrapper.firstElementChild);
      applyLocalizedDom(document.getElementById('voiceAdminModal'));
    }

    getBridge()?.registerManagedModal?.('voiceAdminModal');

    if (!document.getElementById('voiceRecorderBar')) {
      const inputArea = document.querySelector('.input-area');
      const pendingFile = document.getElementById('pendingFile');
      if (inputArea && pendingFile) {
        const bar = document.createElement('div');
        bar.id = 'voiceRecorderBar';
        bar.className = 'voice-recorder-bar hidden';
        bar.innerHTML = `
          <div class="voice-recorder-dot"></div>
          <div class="voice-recorder-text">${t('Recording...')}</div>
          <div class="voice-recorder-time">0:00</div>
        `;
        inputArea.insertBefore(bar, pendingFile);
        applyLocalizedDom(bar);
      }
    }

    bindVoiceUiEvents();
    state.uiReady = true;
  }

  function bindVoiceUiEvents() {
    const modal = document.getElementById('voiceAdminModal');
    if (!modal || modal.dataset.bound === '1') return;
    modal.dataset.bound = '1';

    document.getElementById('voiceAdminClose')?.addEventListener('click', hideVoiceAdminModal);
    modal.addEventListener('click', (event) => {
      if (event.target === modal) hideVoiceAdminModal();
    });

    document.getElementById('voiceActiveProvider')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceFallbackToggle')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceFallbackModel')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceDeepSeekSettings')?.addEventListener('click', () => {
      hideVoiceAdminModal({ immediate: true });
      document.getElementById('settingsDeepSeekAiPanel')?.click();
    });
    document.getElementById('voiceVoskModel')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceWhisperModel')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceOpenAIModel')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceGrokModel')?.addEventListener('change', syncProviderPanels);
    document.getElementById('voiceContextBotToggle')?.addEventListener('change', syncVoiceContextBotSelect);
    document.getElementById('voiceReplaceKeyBtn')?.addEventListener('click', () => {
      const input = document.getElementById('voiceOpenAIKey');
      if (!input) return;
      input.value = '';
      input.focus();
    });
    document.getElementById('voiceReplaceGrokKeyBtn')?.addEventListener('click', () => {
      const input = document.getElementById('voiceGrokKey');
      if (!input) return;
      input.value = '';
      input.focus();
    });
    bindAsyncActionButtons('voiceDeleteKeyBtn', null, 'Deleting...', deleteOpenAIKey);
    bindAsyncActionButtons('voiceDeleteGrokKeyBtn', null, 'Deleting...', deleteGrokKey);
    bindAsyncActionButtons('voiceSaveSettingsBtn', null, 'Saving...', saveVoiceSettings);
    bindAsyncActionButtons('voiceTestModelBtn', null, 'Testing...', testCurrentModel);
  }

  async function refreshPublicFeatures() {
    if (!getBridge()) return;
    try {
      const data = await getBridge().api('/api/features');
      state.features = {
        voice_notes_enabled: Boolean(data.voice_notes_enabled),
        auto_transcribe_on_send: Boolean(data.auto_transcribe_on_send),
        voice_note_ui_mode: data.voice_note_ui_mode || 'compact',
        video_notes_enabled: data.video_notes_enabled !== false,
        video_note_default_shape_id: data.video_note_default_shape_id || 'banana-fat',
        video_note_transcription_mode: data.video_note_transcription_mode || 'manual',
        video_note_transcription_provider: data.video_note_transcription_provider || 'voice',
        video_note_max_duration_ms: Number(data.video_note_max_duration_ms || 30000),
      };
      state.featuresLoaded = true;
    } catch {}
    syncSendButtonState();
    refreshVisibleVoiceRows();
    window.BananzaVideoNoteHooks?.refreshRows?.();
  }

  function syncSendButtonState() {
    const bridge = getBridge();
    const { sendBtn, msgInput } = getDom();
    if (!sendBtn || !bridge) return;
    const hasText = Boolean(msgInput?.value.trim());
    const hasPendingFiles = Boolean(bridge.getPendingFiles?.().length);
    const hasChat = Boolean(bridge.getCurrentChatId?.());
    const isEditing = Boolean(bridge.getEditTo?.());
    const keepSendIcon = sendBtn.classList.contains('send-fly');
    const dictationMode = isDictationMode();
    const mediaNotesEnabled = Boolean(
      state.features.voice_notes_enabled ||
      state.features.video_notes_enabled
    );
    const showMicMode = Boolean(
      mediaNotesEnabled &&
      hasChat &&
      !hasText &&
      !hasPendingFiles &&
      !isEditing &&
      !state.recorder.uploading &&
      !keepSendIcon
    );
    const keepMicMode = showMicMode || Boolean(state.recorder.recording);
    sendBtn.classList.toggle('voice-enabled', mediaNotesEnabled);
    sendBtn.classList.toggle('is-mic-mode', keepMicMode);
    sendBtn.classList.toggle('is-send-mode', !keepMicMode && !state.recorder.recording);
    sendBtn.classList.toggle('is-recording', Boolean(state.recorder.recording));
    sendBtn.classList.toggle('is-hold-armed', Boolean(state.recorder.holdTimer) && keepMicMode && !state.recorder.recording);
    sendBtn.classList.toggle('is-uploading', Boolean(state.recorder.uploading));
    sendBtn.title = state.recorder.recording
      ? t('Recording in progress')
      : state.recorder.uploading
        ? t(dictationMode ? 'Transcribing...' : 'Sending voice message')
        : isEditing
          ? t('Save')
          : showMicMode
            ? t(dictationMode ? 'Hold to dictate into message' : 'Hold to record voice message')
            : t('Send');
    window.BananzaMediaNoteHooks?.refreshComposerState?.({
      showMicMode: keepMicMode,
      isEditing,
      isRecording: Boolean(state.recorder.recording),
      isUploading: Boolean(state.recorder.uploading),
      microphoneMode: currentMicrophoneMode(),
      features: { ...state.features },
    });
  }

  async function ensureRecorderWorklet(audioContext) {
    if (!audioContext?.audioWorklet?.addModule) return false;
    try {
      await audioContext.audioWorklet.addModule('/js/voice-recorder-worklet.js');
      return true;
    } catch {
      return false;
    }
  }

  async function createRecorderGraph(audioContext, stream, chunks) {
    const source = audioContext.createMediaStreamSource(stream);

    if (await ensureRecorderWorklet(audioContext)) {
      const processor = new AudioWorkletNode(audioContext, 'bananza-voice-recorder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      const sink = audioContext.createGain();
      sink.gain.value = 0;
      processor.port.onmessage = (event) => {
        if (!state.recorder.recording) return;
        const channelData = event.data;
        if (!channelData?.length) return;
        chunks.push(channelData instanceof Float32Array ? channelData : new Float32Array(channelData));
      };
      source.connect(processor);
      processor.connect(sink);
      sink.connect(audioContext.destination);
      return { source, processor, sink };
    }

    const processor = audioContext.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (audioEvent) => {
      if (!state.recorder.recording) return;
      chunks.push(new Float32Array(audioEvent.inputBuffer.getChannelData(0)));
    };
    source.connect(processor);
    processor.connect(audioContext.destination);
    return { source, processor, sink: null };
  }

  function syncAdminEntryVisibility() {
    const btn = document.getElementById('settingsVoicePanel');
    if (!btn) return;
    btn.classList.toggle('hidden', !isAdmin());
  }

  async function openVoiceAdminModal() {
    if (!isAdmin()) return;
    ensureVoiceUi();
    if (getBridge()?.openManagedModal) getBridge().openManagedModal('voiceAdminModal');
    else document.getElementById('voiceAdminModal')?.classList.remove('hidden');
    await loadAdminSettings();
  }

  function hideVoiceAdminModal(options = {}) {
    if (getBridge()?.closeManagedModal) {
      getBridge().closeManagedModal('voiceAdminModal', options);
      return;
    }
    document.getElementById('voiceAdminModal')?.classList.add('hidden');
  }

  function setAdminStatus(message, kind) {
    const el = document.getElementById('voiceAdminStatus');
    if (!el) return;
    if (!message) {
      el.className = 'voice-admin-status hidden';
      el.textContent = '';
      return;
    }
    el.className = `voice-admin-status ${kind || ''}`;
    el.textContent = tx(message);
  }

  function resolveActionButtons(targetIds) {
    const ids = Array.isArray(targetIds) ? targetIds : [targetIds];
    return ids
      .map((targetId) => (typeof targetId === 'string' ? document.getElementById(targetId) : targetId))
      .filter(Boolean);
  }

  function setActionButtonsPending(targetIds, pending = false, pendingLabel = '') {
    const buttons = resolveActionButtons(targetIds);
    buttons.forEach((btn) => {
      if (pending) {
        btn.dataset.pendingRestoreLabel = btn.textContent || '';
        btn.dataset.pendingRestoreDisabled = btn.disabled ? '1' : '0';
        btn.dataset.adminBusy = '1';
        btn.disabled = true;
        btn.classList.add('is-pending');
        btn.setAttribute('aria-busy', 'true');
        if (pendingLabel) btn.textContent = tx(pendingLabel);
        return;
      }
      const restoreDisabled = btn.dataset.pendingRestoreDisabled === '1';
      if (Object.prototype.hasOwnProperty.call(btn.dataset, 'pendingRestoreLabel')) {
        btn.textContent = btn.dataset.pendingRestoreLabel;
      }
      btn.disabled = restoreDisabled;
      btn.classList.remove('is-pending');
      btn.removeAttribute('aria-busy');
      delete btn.dataset.adminBusy;
      delete btn.dataset.pendingRestoreLabel;
      delete btn.dataset.pendingRestoreDisabled;
    });
    return buttons;
  }

  async function withActionButtons(targetIds, pendingLabel, task) {
    const buttons = resolveActionButtons(targetIds);
    if (buttons.some((btn) => btn.dataset.adminBusy === '1')) return;
    setActionButtonsPending(buttons, true, pendingLabel);
    try {
      return await task();
    } finally {
      setActionButtonsPending(buttons, false);
    }
  }

  function bindAsyncActionButtons(triggerIds, targetIds, pendingLabel, task) {
    const triggers = resolveActionButtons(triggerIds);
    const busyTargets = targetIds == null ? triggerIds : targetIds;
    triggers.forEach((btn) => {
      btn.addEventListener('click', () => {
        withActionButtons(busyTargets, pendingLabel, async () => {
          await task();
        }).catch((error) => {
          console.error('Voice admin action failed', error);
        });
      });
    });
  }

  async function loadAdminSettings() {
    if (state.admin.loading) return;
    state.admin.loading = true;
    setAdminStatus('Loading settings...', 'pending');
    try {
      const data = await getBridge().api('/api/admin/voice-settings');
      state.admin.settings = data.settings;
      state.admin.options = data.options;
      state.admin.contextConvertBots = data.contextConvertBots || [];
      fillAdminForm();
      renderLastTest();
      setAdminStatus('', '');
    } catch (error) {
      setAdminStatus(error.message || 'Could not load settings', 'error');
    } finally {
      state.admin.loading = false;
    }
  }

  function fillSelect(selectId, items, selectedValue, emptyLabel = 'No available options') {
    const select = document.getElementById(selectId);
    if (!select) return;
    const normalizedItems = Array.isArray(items) ? items : [];
    if (!normalizedItems.length) {
      select.innerHTML = `<option value="">${escapeHtml(tx(emptyLabel))}</option>`;
      select.value = '';
      select.disabled = true;
      return;
    }
    select.disabled = false;
    select.innerHTML = normalizedItems
      .map((item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(tx(item.label))}</option>`)
      .join('');
    select.value = selectedValue || (normalizedItems[0] ? normalizedItems[0].value : '');
  }

  function voiceContextProviderLabel(provider = 'openai') {
    const value = String(provider || 'openai').toLowerCase();
    if (value === 'deepseek') return 'DeepSeek';
    if (value === 'qwen') return 'Qwen';
    if (value === 'yandex') return 'Yandex';
    if (value === 'grok') return 'Grok';
    return 'OpenAI';
  }

  function canSelectVoiceContextBot(bot) {
    return Boolean(bot && bot.enabled !== false && bot.provider_enabled !== false);
  }

  function voiceContextBotLabel(bot) {
    const model = bot?.response_model ? ` / ${bot.response_model}` : '';
    return `${bot?.name || t('Unnamed bot')} (${voiceContextProviderLabel(bot?.provider)}${model})`;
  }

  function fillVoiceContextBotSelect(selectedValue) {
    const select = document.getElementById('voiceContextBotSelect');
    if (!select) return;
    const selectedId = Number(selectedValue || 0);
    const bots = Array.isArray(state.admin.contextConvertBots) ? state.admin.contextConvertBots : [];
    const selectableBots = bots.filter(canSelectVoiceContextBot);
    const selectedUnavailable = selectedId
      ? bots.find((bot) => Number(bot.id || 0) === selectedId && !canSelectVoiceContextBot(bot))
      : null;
    const options = [];
    if (selectedUnavailable) {
      options.push(`<option value="${Number(selectedUnavailable.id)}" disabled>${escapeHtml(`${voiceContextBotLabel(selectedUnavailable)} - ${t('Unavailable')}`)}</option>`);
    }
    options.push(...selectableBots.map((bot) => (
      `<option value="${Number(bot.id || 0)}">${escapeHtml(voiceContextBotLabel(bot))}</option>`
    )));
    if (!options.length) {
      select.innerHTML = `<option value="">${escapeHtml(t('No context convert bots available'))}</option>`;
      select.value = '';
      return;
    }
    select.innerHTML = options.join('');
    select.value = selectedId ? String(selectedId) : String(selectableBots[0]?.id || '');
  }

  function syncVoiceContextBotSelect() {
    const toggle = document.getElementById('voiceContextBotToggle');
    const select = document.getElementById('voiceContextBotSelect');
    const hint = document.getElementById('voiceContextBotHint');
    if (!select) return;
    const hasSelectableBots = (Array.isArray(state.admin.contextConvertBots) ? state.admin.contextConvertBots : [])
      .some(canSelectVoiceContextBot);
    select.disabled = !toggle?.checked || !hasSelectableBots;
    if (hint) {
      hint.textContent = hasSelectableBots
        ? t('Selected bot will rewrite the raw transcript before it appears in dictation, voice messages, video note transcription, or call transcription that uses voice-message settings.')
        : t('No context convert bots available');
    }
  }

  function fillAdminForm() {
    const settings = state.admin.settings;
    const options = state.admin.options;
    if (!settings || !options) return;

    document.getElementById('voiceEnabledToggle').checked = Boolean(settings.voice_notes_enabled);
    document.getElementById('voiceAutoTranscribeToggle').checked = Boolean(settings.auto_transcribe_on_send);
    document.getElementById('voiceFallbackToggle').checked = Boolean(settings.fallback_to_openai);
    document.getElementById('voiceFallbackModel').value = '';
    document.getElementById('voiceContextBotToggle').checked = Boolean(settings.context_bot_enabled);
    fillVoiceContextBotSelect(settings.context_bot_id);
    fillSelect('voiceNoteUiMode', options.ui_modes || [
      { value: 'compact', label: t('Compact') },
      { value: 'full', label: t('Full') },
    ], settings.voice_note_ui_mode || 'compact');
    document.getElementById('voiceMinRecordMs').value = settings.min_record_ms;
    document.getElementById('voiceMaxRecordMs').value = settings.max_record_ms;
    document.getElementById('voiceTimeoutMs').value = settings.transcription_timeout_ms;
    document.getElementById('voiceQueueConcurrency').value = settings.queue_concurrency;

    fillSelect('voiceActiveProvider', options.providers, settings.active_provider);
    fillSelect('voiceVoskModel', options.models?.vosk || [], settings.vosk_model);
    fillSelect('voiceWhisperModel', options.models?.whisper || [], settings.whisper_model);
    fillSelect('voiceOpenAIModel', options.models?.openai || [], settings.openai_model);
    fillSelect('voiceGrokModel', options.models?.grok || [], 'speech-to-text');

    document.getElementById('voiceVoskHelperUrl').value = settings.vosk_helper_url || '';
    document.getElementById('voiceVoskModelPath').value = settings.vosk_model_path || '';
    document.getElementById('voiceWhisperHelperUrl').value = settings.whisper_helper_url || '';
    document.getElementById('voiceWhisperModelsDir').value = settings.whisper_models_dir || '';
    document.getElementById('voiceWhisperLanguage').value = settings.whisper_language || 'ru';
    document.getElementById('voiceOpenAILanguage').value = settings.openai_language || 'ru';
    document.getElementById('voiceOpenAIKey').value = '';
    document.getElementById('voiceOpenAIKey').placeholder = settings.masked_openai_key
      ? t('Saved key {key}', { key: settings.masked_openai_key })
      : t('Enter a new key');
    document.getElementById('voiceOpenAIKeyState').textContent = settings.has_openai_key
      ? t('Key saved: {key}', { key: settings.masked_openai_key })
      : t('Key not saved');
    document.getElementById('voiceDeleteKeyBtn').classList.toggle('hidden', !settings.has_openai_key);
    document.getElementById('voiceGrokLanguage').value = settings.grok_language || 'ru';
    document.getElementById('voiceGrokKey').value = '';
    document.getElementById('voiceGrokKey').placeholder = settings.masked_grok_key
      ? t('Saved key {key}', { key: settings.masked_grok_key })
      : t('Enter a new key');
    document.getElementById('voiceGrokKeyState').textContent = settings.has_grok_key
      ? t('Key saved: {key}', { key: settings.masked_grok_key })
      : t('Key not saved');
    document.getElementById('voiceDeleteGrokKeyBtn').classList.toggle('hidden', !settings.has_grok_key);
    document.getElementById('voiceFallbackModel').replaceChildren();
    syncProviderPanels();
    syncVoiceContextBotSelect();
  }

  function syncFallbackModel(provider, selectedModel) {
    const enabled = document.getElementById('voiceFallbackToggle').checked;
    document.getElementById('voiceFallbackField').classList.toggle('hidden', !enabled);
    const fallback = document.getElementById('voiceFallbackModel');
    const openai = document.getElementById('voiceOpenAIModel').value;
    const preferred = fallback.value || state.admin.settings?.fallback_model || openai;
    const options = state.admin.options;
    const choices = (options?.providers || []).flatMap(({ value, label }) =>
      (options.models?.[value] || []).filter((model) => model.value !== selectedModel)
        .map((model) => ({ value: model.value, label: label === model.label ? tx(label) : `${tx(label)} — ${tx(model.label)}` })));
    const alternative = options?.models?.[provider]?.find((model) => model.value !== selectedModel);
    const selected = choices.some((item) => item.value === preferred)
      ? preferred : alternative?.value || openai;
    fillSelect('voiceFallbackModel', choices, selected);
    fallback.disabled = !enabled || !choices.length;
  }

  function syncProviderPanels() {
    const provider = document.getElementById('voiceActiveProvider')?.value || 'vosk';
    const providerHint = document.getElementById('voiceProviderHint');
    const selectedMeta = document.getElementById('voiceSelectedModelMeta');
    const testBtn = document.getElementById('voiceTestModelBtn');
    const labels = { openai: 'OpenAI', grok: 'Grok', whisper: 'Whisper', vosk: 'Vosk', deepseek: 'DeepSeek' };
    const providerLabel = labels[provider];
    const selectedModel = provider === 'deepseek' ? 'deepseek-asr'
      : document.getElementById(`voice${providerLabel}Model`)?.value || t('not selected');

    syncFallbackModel(provider, selectedModel);
    const fallback = document.getElementById('voiceFallbackModel');
    const usesDeepSeek = provider === 'deepseek' || (!fallback.disabled && fallback.value === 'deepseek-asr');
    document.getElementById('voiceProviderDeepSeek').classList.toggle('hidden', !usesDeepSeek);
    document.getElementById('voiceDeepSeekKeyState').textContent =
      t(state.admin.settings?.has_deepseek_key ? 'deepseekAsr.ready' : 'deepseekAsr.missing');
    document.getElementById('voiceProviderVosk')?.classList.toggle('hidden', provider !== 'vosk');
    document.getElementById('voiceProviderWhisper')?.classList.toggle('hidden', provider !== 'whisper');
    document.getElementById('voiceProviderOpenAI')?.classList.toggle('hidden', provider !== 'openai');
    document.getElementById('voiceProviderGrok')?.classList.toggle('hidden', provider !== 'grok');
    if (providerHint) {
      providerHint.textContent = provider === 'deepseek' ? t('deepseekAsr.label') : provider === 'openai'
        ? t('Choose an OpenAI model below. A saved API key is required for testing.')
        : provider === 'grok'
          ? t('Choose a Grok STT profile below. A saved Grok API key is required for testing.')
          : provider === 'whisper'
            ? t('Choose a local Whisper model below, then press Test model.')
            : t('Choose a Vosk model below, then press Test model.');
    }
    if (selectedMeta) {
      selectedMeta.textContent = t('Selected now: {provider} / {model}', {
        provider: providerLabel,
        model: selectedModel,
      });
    }
    if (testBtn) {
      testBtn.title = t('Test {provider}: {model}', {
        provider: providerLabel,
        model: selectedModel,
      });
    }
  }

  function serializeAdminForm() {
    return {
      voice_notes_enabled: document.getElementById('voiceEnabledToggle')?.checked || false,
      auto_transcribe_on_send: document.getElementById('voiceAutoTranscribeToggle')?.checked || false,
      fallback_to_openai: document.getElementById('voiceFallbackToggle')?.checked || false,
      fallback_model: document.getElementById('voiceFallbackModel').value,
      context_bot_enabled: document.getElementById('voiceContextBotToggle')?.checked || false,
      context_bot_id: Number(document.getElementById('voiceContextBotSelect')?.value || 0) || null,
      voice_note_ui_mode: document.getElementById('voiceNoteUiMode')?.value || 'compact',
      active_provider: document.getElementById('voiceActiveProvider')?.value || 'vosk',
      min_record_ms: Number(document.getElementById('voiceMinRecordMs')?.value || 500),
      max_record_ms: Number(document.getElementById('voiceMaxRecordMs')?.value || 120000),
      transcription_timeout_ms: Number(document.getElementById('voiceTimeoutMs')?.value || 60000),
      queue_concurrency: Number(document.getElementById('voiceQueueConcurrency')?.value || 1),
      vosk_helper_url: document.getElementById('voiceVoskHelperUrl')?.value || '',
      vosk_model: document.getElementById('voiceVoskModel')?.value || '',
      vosk_model_path: document.getElementById('voiceVoskModelPath')?.value || '',
      whisper_helper_url: document.getElementById('voiceWhisperHelperUrl')?.value || '',
      whisper_model: document.getElementById('voiceWhisperModel')?.value || '',
      whisper_models_dir: document.getElementById('voiceWhisperModelsDir')?.value || '',
      whisper_language: document.getElementById('voiceWhisperLanguage')?.value || 'ru',
      openai_model: document.getElementById('voiceOpenAIModel')?.value || '',
      openai_language: document.getElementById('voiceOpenAILanguage')?.value || 'ru',
      openai_api_key: document.getElementById('voiceOpenAIKey')?.value || '',
      grok_language: document.getElementById('voiceGrokLanguage')?.value || 'ru',
      grok_api_key: document.getElementById('voiceGrokKey')?.value || '',
    };
  }

  async function saveVoiceSettings() {
    setAdminStatus('Saving settings...', 'pending');
    try {
      const data = await getBridge().api('/api/admin/voice-settings', {
        method: 'PUT',
        body: serializeAdminForm(),
      });
      state.admin.settings = data.settings;
      state.admin.options = data.options;
      state.admin.contextConvertBots = data.contextConvertBots || state.admin.contextConvertBots;
      state.features = data.publicSettings || state.features;
      state.featuresLoaded = true;
      fillAdminForm();
      renderLastTest();
      syncSendButtonState();
      refreshVisibleVoiceRows();
      setAdminStatus('Settings saved', 'success');
    } catch (error) {
      setAdminStatus(error.message || 'Could not save settings', 'error');
    }
  }

  async function deleteOpenAIKey() {
    if (!(await window.BananzaDialogs.confirm(t('Delete saved OpenAI API key?')))) return;
    setAdminStatus('Deleting key...', 'pending');
    try {
      const data = await getBridge().api('/api/admin/voice-settings/openai-key', {
        method: 'DELETE',
      });
      state.admin.settings = data.settings;
      state.admin.options = data.options;
      fillAdminForm();
      setAdminStatus('Key deleted', 'success');
    } catch (error) {
      setAdminStatus(error.message || 'Could not delete key', 'error');
    }
  }

  async function deleteGrokKey() {
    if (!(await window.BananzaDialogs.confirm(t('Delete saved Grok API key?')))) return;
    setAdminStatus('Deleting key...', 'pending');
    try {
      const data = await getBridge().api('/api/admin/voice-settings/grok-key', {
        method: 'DELETE',
      });
      state.admin.settings = data.settings;
      state.admin.options = data.options;
      fillAdminForm();
      setAdminStatus('Key deleted', 'success');
    } catch (error) {
      setAdminStatus(error.message || 'Could not delete key', 'error');
    }
  }

  async function testCurrentModel() {
    setAdminStatus('Testing model...', 'pending');
    try {
      const data = await getBridge().api('/api/admin/voice-settings/test-model', {
        method: 'POST',
        body: serializeAdminForm(),
      });
      state.admin.settings = data.settings || state.admin.settings;
      syncProviderPanels();
      renderLastTest({ ...data.result, error: data.error });
      setAdminStatus(
        data.ok === false ? (data.error || 'Model test failed') : 'Model test passed',
        data.ok === false ? 'error' : 'success'
      );
    } catch (error) {
      setAdminStatus(error.message || 'Model test failed', 'error');
    }
  }

  function renderLastTest(overrideResult) {
    const el = document.getElementById('voiceLastTest');
    const settings = state.admin.settings;
    if (!el || !settings) return;

    const result = overrideResult || (
      settings.last_model_test_at ? {
        status: settings.last_model_test_status,
        provider: settings.last_model_test_provider,
        model: settings.last_model_test_model,
        latencyMs: settings.last_model_test_latency_ms,
        testedAt: settings.last_model_test_at,
        text: settings.last_model_test_excerpt,
        error: settings.last_model_test_error,
      } : null
    );

    if (!result) {
      el.className = 'voice-last-test hidden';
      el.innerHTML = '';
      return;
    }

    const testedAt = result.testedAt ? new Date(result.testedAt).toLocaleString() : '—';
    const bodyText = result.status === 'success'
      ? escapeHtml(result.text || '—')
      : escapeHtml(tx(result.error || t('Error')));
    el.className = `voice-last-test ${result.status === 'success' ? 'success' : 'error'}`;
    el.innerHTML = `
      <div class="voice-last-test-title">${t('Last model test')}</div>
      <div><strong>${t('Status')}:</strong> ${result.status === 'success' ? t('success') : t('error')}</div>
      <div><strong>${t('Provider')}:</strong> ${escapeHtml(result.provider || '—')}</div>
      <div><strong>${t('Model')}:</strong> ${escapeHtml(result.model || '—')}</div>
      <div><strong>${t('Response time')}:</strong> ${result.latencyMs != null ? `${result.latencyMs} ${t('ms')}` : '—'}</div>
      <div><strong>${t('Tested')}:</strong> ${escapeHtml(testedAt)}</div>
      <div class="voice-last-test-body">${bodyText}</div>
    `;
  }

  function handleWSMessage(msg) {
    if (msg.type === 'voice_settings_updated') {
      state.features = {
        ...state.features,
        voice_notes_enabled: Boolean(msg.settings?.voice_notes_enabled),
        auto_transcribe_on_send: Boolean(msg.settings?.auto_transcribe_on_send),
        voice_note_ui_mode: msg.settings?.voice_note_ui_mode || 'compact',
      };
      state.featuresLoaded = true;
      syncSendButtonState();
      refreshVisibleVoiceRows();
      return;
    }

    if (msg.type === 'video_note_settings_updated') {
      state.features = {
        ...state.features,
        video_notes_enabled: msg.settings?.video_notes_enabled !== false,
        video_note_default_shape_id: msg.settings?.video_note_default_shape_id || 'banana-fat',
        video_note_transcription_mode: msg.settings?.video_note_transcription_mode || 'manual',
        video_note_transcription_provider: msg.settings?.video_note_transcription_provider || 'voice',
        video_note_max_duration_ms: Number(msg.settings?.video_note_max_duration_ms || 30000),
      };
      state.featuresLoaded = true;
      syncSendButtonState();
      window.BananzaVideoNoteHooks?.refreshRows?.();
      return;
    }

    if (msg.type === 'message_transcription') {
      applyTranscriptionUpdate(msg);
    }
  }

  function decorateMessageRow(row, msg) {
    if (!row || !msg) return;
    row.__voiceMessage = {
      ...(row.__voiceMessage || {}),
      id: msg.id,
      is_voice_note: Boolean(msg.is_voice_note),
      is_video_note: Boolean(msg.is_video_note),
      voice_duration_ms: msg.voice_duration_ms,
      transcription_status: msg.transcription_status || 'idle',
      transcription_text: msg.transcription_text || '',
      transcription_provider: msg.transcription_provider || '',
      transcription_model: msg.transcription_model || '',
      transcription_error: msg.transcription_error || '',
    };
    renderVoiceRow(row, row.__voiceMessage);
  }

  function refreshVisibleVoiceRows() {
    const { messagesEl } = getDom();
    if (!messagesEl) return;
    messagesEl.querySelectorAll('.msg-row').forEach((row) => {
      if (!row.__voiceMessage && row.__voiceBootstrap?.is_voice_note) {
        row.__voiceMessage = { ...row.__voiceBootstrap };
      }
      if (row.__voiceMessage?.is_voice_note) {
        renderVoiceRow(row, row.__voiceMessage);
      }
    });
  }

  function ensureVoiceAudioSnapshot(audioWrap) {
    if (!audioWrap.dataset.originalHtml) {
      audioWrap.dataset.originalHtml = audioWrap.innerHTML;
    }
    const titleEl = audioWrap.querySelector('div');
    if (titleEl && !audioWrap.dataset.originalTitle) {
      audioWrap.dataset.originalTitle = titleEl.textContent || '';
    }
    const sourceEl = audioWrap.querySelector('audio source');
    const audioEl = audioWrap.querySelector('audio');
    if (!audioWrap.dataset.voiceSrc) {
      audioWrap.dataset.voiceSrc = sourceEl?.src || audioEl?.src || '';
    }
    if (!audioWrap.dataset.voiceMime) {
      audioWrap.dataset.voiceMime = sourceEl?.type || '';
    }
  }

  function stopActiveCompactPlayback(exceptAudio = null) {
    const activeAudio = state.playback.activeAudio;
    if (!activeAudio || activeAudio === exceptAudio) return;
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {}
    if (state.playback.activeButton) {
      syncCompactPlayButton(state.playback.activeButton, false);
    }
    state.playback.activeAudio = null;
    state.playback.activeButton = null;
  }

  function syncCompactPlayButton(button, isPlaying) {
    if (!button) return;
    button.textContent = isPlaying ? '❚❚' : '▶';
    button.classList.toggle('is-playing', isPlaying);
    button.setAttribute('aria-label', t(isPlaying ? 'Pause voice note' : 'Play voice note'));
  }

  function bindCompactVoicePlayer(audioWrap, button) {
    const audioEl = audioWrap.querySelector('.voice-compact-audio');
    if (!audioEl || !button || audioEl.dataset.bound === '1') return;

    audioEl.dataset.bound = '1';
    syncCompactPlayButton(button, false);

    button.addEventListener('click', () => {
      if (audioEl.paused) {
        const duration = Number(audioEl.duration || 0);
        if (audioEl.ended || (duration > 0 && Number(audioEl.currentTime || 0) >= Math.max(0, duration - 0.05))) {
          try {
            audioEl.currentTime = 0;
          } catch {}
        }
        stopActiveCompactPlayback(audioEl);
        audioEl.play().catch(() => {
          syncCompactPlayButton(button, false);
        });
        return;
      }
      audioEl.pause();
    });

    audioEl.addEventListener('play', () => {
      if (state.playback.activeAudio && state.playback.activeAudio !== audioEl) {
        stopActiveCompactPlayback(audioEl);
      }
      state.playback.activeAudio = audioEl;
      state.playback.activeButton = button;
      syncCompactPlayButton(button, true);
    });

    audioEl.addEventListener('pause', () => {
      if (state.playback.activeAudio === audioEl) {
        state.playback.activeAudio = null;
        state.playback.activeButton = null;
      }
      syncCompactPlayButton(button, false);
    });

    audioEl.addEventListener('ended', () => {
      if (state.playback.activeAudio === audioEl) {
        state.playback.activeAudio = null;
        state.playback.activeButton = null;
      }
      syncCompactPlayButton(button, false);
    });
  }

  function restoreVoiceAudioMarkup(audioWrap) {
    ensureVoiceAudioSnapshot(audioWrap);
    if (state.playback.activeAudio && audioWrap.contains(state.playback.activeAudio)) {
      stopActiveCompactPlayback();
    }
    if (audioWrap.dataset.renderMode !== 'full' && audioWrap.dataset.originalHtml) {
      audioWrap.innerHTML = audioWrap.dataset.originalHtml;
    }
    audioWrap.dataset.renderMode = 'full';
  }

  function renderCompactVoiceAudio(audioWrap) {
    ensureVoiceAudioSnapshot(audioWrap);
    if (state.playback.activeAudio && audioWrap.contains(state.playback.activeAudio)) {
      stopActiveCompactPlayback();
    }

    if (audioWrap.dataset.renderMode !== 'compact') {
      const src = audioWrap.dataset.voiceSrc || '';
      const mime = audioWrap.dataset.voiceMime || 'audio/wav';
      audioWrap.innerHTML = `
        <audio class="voice-compact-audio" preload="none">
          <source src="${escapeHtml(src)}" type="${escapeHtml(mime)}">
        </audio>
      `;
      audioWrap.dataset.renderMode = 'compact';
    }
  }

  function ensureCompactFooterButton(bubble) {
    const footer = bubble.querySelector('.msg-footer');
    if (!footer) return null;

    let button = footer.querySelector('.voice-footer-play');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'voice-footer-play';
      button.setAttribute('aria-label', t('Play voice note'));
      footer.insertBefore(button, footer.firstChild);
    }
    return button;
  }

  function removeCompactFooterButton(bubble) {
    const button = bubble?.querySelector('.voice-footer-play');
    if (!button) return;
    if (state.playback.activeButton === button) {
      stopActiveCompactPlayback();
    }
    button.remove();
  }

  function ensureVoicePanel(bubble) {
    let panel = bubble.querySelector('.voice-transcription');
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'voice-transcription';
      const footer = bubble.querySelector('.msg-footer');
      if (footer) bubble.insertBefore(panel, footer);
      else bubble.appendChild(panel);
    }
    return panel;
  }

  function renderFullVoicePanel(panel, message, row) {
    const status = message.transcription_status || 'idle';
    if (status === 'pending') {
      panel.innerHTML = `<div class="voice-transcription-status pending">${t('Transcription...')}</div>`;
      return;
    }

    if (status === 'completed' && message.transcription_text) {
      panel.innerHTML = `
        <div class="voice-transcription-block">
          <div class="voice-transcription-label">${t('Text')}</div>
          <div class="voice-transcription-text">${escapeHtml(message.transcription_text)}</div>
        </div>
      `;
      return;
    }

    if (status === 'error') {
      panel.innerHTML = `
        <div class="voice-transcription-block error">
          <div class="voice-transcription-label">${t('Transcription error')}</div>
          <div class="voice-transcription-text">${escapeHtml(tx(message.transcription_error || t('Could not get text')))}</div>
          <button type="button" class="voice-transcribe-btn retry">${t('Retry')}</button>
        </div>
      `;
      return;
    }

    panel.innerHTML = `<button type="button" class="voice-transcribe-btn">${t('To text')}</button>`;
  }

  function renderCompactVoicePanel(panel, message, row) {
    const status = message.transcription_status || 'idle';
    if (status === 'pending') {
      panel.innerHTML = `<div class="voice-transcription-inline pending">${t('Transcription...')}</div>`;
      return;
    }

    if (status === 'completed' && message.transcription_text) {
      panel.innerHTML = `
        <div class="voice-transcription-compact-text">${escapeHtml(message.transcription_text)}</div>
      `;
      return;
    }

    if (status === 'error') {
      panel.innerHTML = `
        <div class="voice-transcription-inline error">
          <span class="voice-transcription-inline-text">${escapeHtml(tx(message.transcription_error || t('Transcription error')))}</span>
          <button type="button" class="voice-transcribe-btn compact retry">${t('Retry')}</button>
        </div>
      `;
      return;
    }

    panel.innerHTML = `<button type="button" class="voice-transcribe-btn compact">${t('To text')}</button>`;
  }

  function renderVoiceRow(row, message) {
    if (!row || !message?.is_voice_note) return;
    const bubble = row.querySelector('.msg-bubble');
    const audioWrap = row.querySelector('.msg-audio');
    const isPlainVoiceNote = !Boolean(message?.is_video_note || row.__messageData?.is_video_note);
    if (!bubble || !audioWrap || !isPlainVoiceNote) {
      teardownVoiceProgress(row);
      return;
    }

    ensureVoiceAudioSnapshot(audioWrap);
    let panel = bubble.querySelector('.voice-transcription');
    let audioEl = null;

    if (!state.features.voice_notes_enabled) {
      row.classList.remove('voice-note-row', 'voice-note-compact', 'voice-note-full', 'voice-note-transcription-pending');
      restoreVoiceAudioMarkup(audioWrap);
      audioEl = audioWrap.querySelector('audio');
      getBridge()?.bindMediaPlayback?.(audioEl, row.__messageData || message, 'voice-note-audio');
      removeCompactFooterButton(bubble);
      const titleEl = audioWrap.querySelector('div');
      if (titleEl && audioWrap.dataset.originalTitle) {
        titleEl.textContent = audioWrap.dataset.originalTitle;
        titleEl.classList.remove('voice-note-title');
      }
      if (panel) panel.remove();
      teardownVoiceProgress(row);
      return;
    }

    const isCompactMode = (state.features.voice_note_ui_mode || 'compact') === 'compact';
    row.classList.add('voice-note-row');
    row.classList.toggle('voice-note-compact', isCompactMode);
    row.classList.toggle('voice-note-full', !isCompactMode);
    row.classList.toggle('voice-note-transcription-pending', (message.transcription_status || 'idle') === 'pending');

    panel = ensureVoicePanel(bubble);

    if (isCompactMode) {
      renderCompactVoiceAudio(audioWrap);
      audioEl = audioWrap.querySelector('.voice-compact-audio');
      getBridge()?.bindMediaPlayback?.(audioEl, row.__messageData || message, 'voice-note-audio');
      const button = ensureCompactFooterButton(bubble);
      bindCompactVoicePlayer(audioWrap, button);
      renderCompactVoicePanel(panel, message, row);
      bindVoiceProgress(row, bubble, audioEl);
      return;
    }

    restoreVoiceAudioMarkup(audioWrap);
    audioEl = audioWrap.querySelector('audio');
    getBridge()?.bindMediaPlayback?.(audioEl, row.__messageData || message, 'voice-note-audio');
    removeCompactFooterButton(bubble);
    const titleEl = audioWrap.querySelector('div');
    if (titleEl) {
      titleEl.textContent = `${t('Voice message')} · ${formatDurationMs(message.voice_duration_ms)}`;
      titleEl.classList.add('voice-note-title');
    }
    renderFullVoicePanel(panel, message, row);
    bindVoiceProgress(row, bubble, audioEl);
  }

  async function requestManualTranscription(messageId, row) {
    try {
      const response = await getBridge().api(`/api/messages/${messageId}/transcribe`, {
        method: 'POST',
      });
      if (response?.status === 'completed' && response?.text) {
        applyTranscriptionUpdate({
          type: 'message_transcription',
          messageId,
          chatId: response.chatId || row?.__messageData?.chat_id || row?.__messageData?.chatId || 0,
          status: response.status,
          text: response.text,
          provider: response.provider || '',
          model: response.model || '',
          error: response.error || '',
        });
        return;
      }
      if (row?.__voiceMessage) {
        row.__voiceMessage.transcription_status = response?.status || 'pending';
        row.__voiceMessage.transcription_text = response?.text || '';
        row.__voiceMessage.transcription_provider = response?.provider || '';
        row.__voiceMessage.transcription_model = response?.model || '';
        row.__voiceMessage.transcription_error = response?.error || '';
        renderVoiceRow(row, row.__voiceMessage);
      }
      if (row?.__messageData) {
        row.__messageData.transcription_status = response?.status || 'pending';
        row.__messageData.transcription_text = response?.text || '';
        row.__messageData.transcription_provider = response?.provider || '';
        row.__messageData.transcription_model = response?.model || '';
        row.__messageData.transcription_error = response?.error || '';
      }
      const resolvedChatId = Number(
        response?.chatId || row?.__messageData?.chat_id || row?.__messageData?.chatId || getBridge()?.getCurrentChatId?.() || 0
      );
      if (resolvedChatId && window.messageCache?.patchMessage) {
        window.messageCache.patchMessage(resolvedChatId, messageId, {
          transcription_status: response?.status || 'pending',
          transcription_text: response?.text || '',
          transcription_provider: response?.provider || '',
          transcription_model: response?.model || '',
          transcription_error: response?.error || '',
        }).catch(() => {});
      }
    } catch (error) {
      if (row?.__voiceMessage) {
        row.__voiceMessage.transcription_status = 'error';
        row.__voiceMessage.transcription_error = error.message || t('Could not start transcription');
        renderVoiceRow(row, row.__voiceMessage);
      }
    }
  }

  function applyTranscriptionUpdate(msg) {
    const { messagesEl } = getDom();
    if (!messagesEl) return;
    if (msg.status === 'completed' && msg.text) {
      getBridge()?.updateReplyPreview?.(msg.messageId, msg.text.substring(0, 100));
      messagesEl.querySelectorAll(`.msg-reply[data-reply-id="${msg.messageId}"] .msg-reply-text`).forEach((el) => {
        el.textContent = msg.text.substring(0, 100);
      });
    }
    const row = messagesEl?.querySelector(`[data-msg-id="${msg.messageId}"]`);
    const resolvedChatId = Number(
      msg.chatId || row?.__messageData?.chat_id || row?.__messageData?.chatId || getBridge()?.getCurrentChatId?.() || 0
    );
    const wasAtBottom = isMessagesNearBottom(messagesEl, 48);
    if (resolvedChatId && window.messageCache?.patchMessage) {
      window.messageCache.patchMessage(resolvedChatId, msg.messageId, {
        transcription_status: msg.status || 'idle',
        transcription_text: msg.text || '',
        transcription_provider: msg.provider || '',
        transcription_model: msg.model || '',
        transcription_error: msg.error || '',
      }).catch(() => {});
    }
    if (!row) return;
    row.__voiceMessage = {
      ...(row.__voiceMessage || {}),
      id: msg.messageId,
      is_voice_note: true,
      transcription_status: msg.status || 'idle',
      transcription_text: msg.text || '',
      transcription_provider: msg.provider || '',
      transcription_model: msg.model || '',
      transcription_error: msg.error || '',
    };
    if (row.__replyPayload && msg.status === 'completed' && msg.text) {
      row.__replyPayload.text = msg.text.substring(0, 100);
    }
    if (row.__messageData) {
      row.__messageData.is_voice_note = true;
      row.__messageData.transcription_status = msg.status || 'idle';
      row.__messageData.transcription_text = msg.text || '';
      row.__messageData.transcription_provider = msg.provider || '';
      row.__messageData.transcription_model = msg.model || '';
      row.__messageData.transcription_error = msg.error || '';
    }
    renderVoiceRow(row, row.__voiceMessage);
    if (wasAtBottom) settleTranscriptionBottomScroll(resolvedChatId);
  }

  function isMessagesNearBottom(messagesEl, threshold = 48) {
    if (!messagesEl) return false;
    return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight <= threshold;
  }

  function settleTranscriptionBottomScroll(chatId) {
    const targetChatId = Number(chatId || getBridge()?.getCurrentChatId?.() || 0);
    const isStillCurrentChat = () => (
      !targetChatId || Number(getBridge()?.getCurrentChatId?.() || 0) === targetChatId
    );
    const scroll = () => {
      if (!isStillCurrentChat()) return;
      getBridge()?.scrollToBottom?.(true);
    };
    scroll();
    requestAnimationFrame(() => {
      scroll();
      setTimeout(scroll, 80);
    });
  }

  function attachRecorderEvents() {
    const { sendBtn, messagesEl } = getDom();
    if (messagesEl && messagesEl.dataset.voiceMessageBound !== '1') {
      messagesEl.dataset.voiceMessageBound = '1';
      messagesEl.addEventListener('scroll', () => {
        if (state.recorder.recording) updateRecorderBar();
      });

      messagesEl.addEventListener('click', (event) => {
        const transcribeBtn = event.target.closest('.voice-transcribe-btn');
        if (!transcribeBtn) return;
        const row = transcribeBtn.closest('.msg-row');
        const messageId = row?.__voiceMessage?.id || Number(row?.dataset.msgId || 0);
        if (!messageId) return;
        event.preventDefault();
        event.stopPropagation();
        requestManualTranscription(messageId, row);
      });
    }

    if (!sendBtn || sendBtn.dataset.voiceBound === '1' || window.BananzaMediaNoteHooks?.ownsComposer?.()) return;
    sendBtn.dataset.voiceBound = '1';

    sendBtn.addEventListener('click', (event) => {
      if (!state.recorder.suppressNextClick) return;
      state.recorder.suppressNextClick = false;
      sendBtn.blur();
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);

    sendBtn.addEventListener('pointerdown', handleSendPointerDown, { passive: false });
    sendBtn.addEventListener('pointerup', handleSendPointerUp, { passive: false });
    sendBtn.addEventListener('pointercancel', handleSendPointerCancel, { passive: false });
    document.addEventListener('pointerup', handleDocumentSendPointerUp, { passive: false, capture: true });
    document.addEventListener('pointercancel', handleDocumentSendPointerCancel, { passive: false, capture: true });
  }

  function canUseVoiceGesture() {
    const bridge = getBridge();
    const { msgInput } = getDom();
    return Boolean(
      bridge &&
      (state.features.voice_notes_enabled || state.features.video_notes_enabled) &&
      bridge.getCurrentChatId?.() &&
      msgInput &&
      !msgInput.value.trim() &&
      bridge.getPendingFiles?.().length === 0 &&
      !bridge.getEditTo?.() &&
      !state.recorder.recording &&
      !state.recorder.uploading
    );
  }

  function isIosGesturePreparationTarget() {
    return Boolean(getBridge()?.isIosWebkit?.() && window.innerWidth <= 768);
  }

  async function ensureRecorderResources() {
    if (state.recorder.preparePromise) {
      await state.recorder.preparePromise;
    }
    if (
      state.recorder.stream
      && state.recorder.audioContext
      && state.recorder.source
      && state.recorder.processor
    ) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(t('Microphone is not supported by this browser'));
    }
    const preparePromise = (async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error(t('AudioContext is unavailable'));
      }

      let audioContext = null;
      try {
        audioContext = new AudioContextClass();
        await audioContext.resume();
        const chunks = [];
        const { source, processor, sink } = await createRecorderGraph(audioContext, stream, chunks);
        state.recorder.stream = stream;
        state.recorder.audioContext = audioContext;
        state.recorder.source = source;
        state.recorder.processor = processor;
        state.recorder.sink = sink;
        state.recorder.chunks = chunks;
        state.recorder.sampleRate = audioContext.sampleRate || 16000;
      } catch (error) {
        try { stream.getTracks().forEach((track) => track.stop()); } catch {}
        try { audioContext?.close?.().catch(() => {}); } catch {}
        state.recorder.processor = null;
        state.recorder.sink = null;
        state.recorder.source = null;
        state.recorder.stream = null;
        state.recorder.audioContext = null;
        state.recorder.chunks = [];
        throw error;
      }
    })();

    state.recorder.preparePromise = preparePromise;
    try {
      await preparePromise;
    } finally {
      if (state.recorder.preparePromise === preparePromise) {
        state.recorder.preparePromise = null;
      }
    }
  }

  async function prepareRecording() {
    if (!isIosGesturePreparationTarget() || state.recorder.recording) return;
    await ensureRecorderResources();
    state.recorder.prepared = true;
  }

  async function cancelPreparedRecording() {
    if (state.recorder.recording) return;
    if (state.recorder.preparePromise) {
      try {
        await state.recorder.preparePromise;
      } catch {
        return;
      }
    }
    if (!state.recorder.prepared && !state.recorder.stream && !state.recorder.audioContext) return;
    cleanupRecorderGraph({ clearChunks: true });
  }

  function handleSendPointerDown(event) {
    if (typeof event.button === 'number' && event.button !== 0) return;
    event.currentTarget?.blur?.();
    if (!canUseVoiceGesture()) return;
    state.recorder.pointerId = event.pointerId;
    captureRecorderPointer(event.currentTarget, event.pointerId);
    state.recorder.holdTimer = window.setTimeout(() => {
      state.recorder.holdTimer = null;
      syncSendButtonState();
      state.recorder.suppressNextClick = true;
      const startPromise = startRecording();
      state.recorder.startPromise = startPromise;
      startPromise.catch((error) => {
        setRecorderMessage(error.message || 'Could not start recording', 'error');
      }).finally(() => {
        if (state.recorder.startPromise === startPromise) {
          state.recorder.startPromise = null;
          syncSendButtonState();
        }
      });
    }, state.recorder.holdDelayMs);
    syncSendButtonState();
    event.preventDefault();
  }

  function handleSendPointerUp(event) {
    if (!matchesRecorderPointer(event)) return;
    getDom().sendBtn?.blur?.();
    releaseRecorderPointer(event.pointerId);
    state.recorder.pointerId = null;
    if (state.recorder.holdTimer) {
      clearTimeout(state.recorder.holdTimer);
      state.recorder.holdTimer = null;
      syncSendButtonState();
      return;
    }

    if (!state.recorder.recording && state.recorder.startPromise) {
      const startPromise = state.recorder.startPromise;
      event.preventDefault();
      state.recorder.suppressNextClick = true;
      startPromise.then(() => stopRecordingAndSend()).catch(() => {});
      return;
    }

    if (!state.recorder.recording) {
      syncSendButtonState();
      return;
    }
    event.preventDefault();
    state.recorder.suppressNextClick = true;
    stopRecordingAndSend().catch((error) => {
      setRecorderMessage(error.message || 'Could not send voice message', 'error');
    });
  }

  function handleSendPointerCancel(event) {
    if (!matchesRecorderPointer(event)) return;
    getDom().sendBtn?.blur?.();
    releaseRecorderPointer(event.pointerId);
    state.recorder.pointerId = null;
    if (state.recorder.holdTimer) {
      cancelPendingHold();
      event.preventDefault();
      return;
    }
    if (!state.recorder.recording && state.recorder.startPromise) {
      const startPromise = state.recorder.startPromise;
      event.preventDefault();
      startPromise.then(() => cancelActiveRecording()).catch(() => {});
      return;
    }
    if (!state.recorder.recording) return;
    event.preventDefault();
    cancelActiveRecording().catch((error) => {
      setRecorderMessage(error.message || 'Could not cancel voice message', 'error');
    });
  }

  function handleDocumentSendPointerUp(event) {
    if (!matchesRecorderPointer(event)) return;
    if (isSendButtonEventTarget(event)) return;
    handleSendPointerUp(event);
  }

  function handleDocumentSendPointerCancel(event) {
    if (!matchesRecorderPointer(event)) return;
    if (isSendButtonEventTarget(event)) return;
    handleSendPointerCancel(event);
  }

  function isSendButtonEventTarget(event) {
    const sendBtn = getDom().sendBtn;
    return Boolean(sendBtn && (event?.target === sendBtn || sendBtn.contains?.(event?.target)));
  }

  function matchesRecorderPointer(event) {
    if (!state.recorder.holdTimer && !state.recorder.recording && !state.recorder.startPromise) return false;
    if (state.recorder.pointerId == null) return true;
    return Number(event?.pointerId) === Number(state.recorder.pointerId);
  }

  function captureRecorderPointer(target, pointerId) {
    if (pointerId == null || !target?.setPointerCapture) return;
    try {
      target.setPointerCapture(pointerId);
    } catch {}
  }

  function releaseRecorderPointer(pointerId) {
    const sendBtn = getDom().sendBtn;
    if (pointerId == null || !sendBtn?.releasePointerCapture) return;
    try {
      sendBtn.releasePointerCapture(pointerId);
    } catch {}
  }

  function cancelPendingHold() {
    if (!state.recorder.holdTimer) return;
    clearTimeout(state.recorder.holdTimer);
    state.recorder.holdTimer = null;
    state.recorder.pointerId = null;
    syncSendButtonState();
  }

  async function startRecording() {
    if (state.recorder.recording) return;
    await ensureRecorderResources();
    state.recorder.prepared = false;
    state.recorder.recording = true;
    state.recorder.startAt = Date.now();
    state.recorder.chunks.length = 0;
    state.recorder.timerId = window.setInterval(updateRecorderBar, 200);

    syncSendButtonState();
    setRecorderMessage('Recording...', 'recording');
    updateRecorderBar();
    safeVibrate(30);
    getBridge()?.playSound?.('voice_start');
    return;
  }

  async function transcribeDictation(wavBlob, { durationMs, sampleRate } = {}) {
    if (!wavBlob) throw new Error(t('Could not transcribe dictation'));
    const formData = new FormData();
    formData.append('file', wavBlob, `dictation-${Date.now()}.wav`);
    formData.append('durationMs', String(Math.max(0, Math.round(Number(durationMs || 0)))));
    formData.append('sampleRate', String(Math.max(8000, Math.round(Number(sampleRate || 16000)))));

    const response = await getBridge().api('/api/voice/dictation', {
      method: 'POST',
      body: formData,
    });
    const text = String(response?.text || '').trim();
    if (!text) throw new Error(t('Could not transcribe dictation'));
    getBridge()?.insertDictatedText?.(text);
    return response;
  }

  async function stopRecordingAndSend() {
    if (!state.recorder.recording) return;
    const durationMs = Date.now() - state.recorder.startAt;
    const sampleRate = state.recorder.sampleRate || 16000;

    cleanupRecorderGraph();
    getBridge()?.playSound?.('voice_stop');

    const minRecordMs = 0;
    const maxRecordMs = durationMs;
    if (false) {
      setRecorderMessage('Recording is too short', 'error');
      return;
    }

    const safeDurationMs = durationMs;
    const wavBlob = encodeVoiceBlob(state.recorder.chunks, sampleRate, 16000);
    const dictationMode = isDictationMode();
    state.recorder.uploading = true;
    syncSendButtonState();
    setRecorderMessage(dictationMode ? 'Transcribing...' : 'Sending voice message', 'pending');

    try {
      if (dictationMode) {
        await transcribeDictation(wavBlob, { durationMs: safeDurationMs, sampleRate: 16000 });
      } else {
        await getBridge().queueVoiceMessage?.({
          blob: wavBlob,
          durationMs,
          sampleRate: 16000,
          replyTo: getBridge().getReplyTo?.(),
          autoTranscribe: Boolean(state.features.auto_transcribe_on_send),
        });
      }
      hideRecorderBar();
    } catch (error) {
      throw new Error(error.message || t(dictationMode ? 'Could not transcribe dictation' : 'Could not send voice message'));
    } finally {
      state.recorder.uploading = false;
      state.recorder.chunks = [];
      syncSendButtonState();
    }
  }

  async function cancelActiveRecording() {
    if (!state.recorder.recording) return;
    cleanupRecorderGraph({ clearChunks: true });
    getBridge()?.playSound?.('voice_stop');
    hideRecorderBar();
  }

  function cleanupRecorderGraph({ clearChunks = false } = {}) {
    state.recorder.recording = false;
    state.recorder.prepared = false;
    state.recorder.startAt = 0;
    if (state.recorder.timerId) {
      clearInterval(state.recorder.timerId);
      state.recorder.timerId = null;
    }
    if (state.recorder.processor?.port) {
      state.recorder.processor.port.onmessage = null;
    }
    state.recorder.processor?.disconnect();
    state.recorder.sink?.disconnect();
    state.recorder.source?.disconnect();
    state.recorder.stream?.getTracks().forEach((track) => track.stop());
    state.recorder.audioContext?.close().catch(() => {});
    state.recorder.processor = null;
    state.recorder.sink = null;
    state.recorder.source = null;
    state.recorder.stream = null;
    state.recorder.audioContext = null;
    if (clearChunks) state.recorder.chunks = [];
    syncSendButtonState();
  }

  function mergeChunks(chunks) {
    const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const result = new Float32Array(totalLength);
    let offset = 0;
    chunks.forEach((chunk) => {
      result.set(chunk, offset);
      offset += chunk.length;
    });
    return result;
  }

  function downsampleBuffer(buffer, sourceSampleRate, targetSampleRate) {
    if (targetSampleRate >= sourceSampleRate) return buffer;
    const ratio = sourceSampleRate / targetSampleRate;
    const length = Math.round(buffer.length / ratio);
    const result = new Float32Array(length);
    let offsetResult = 0;
    let offsetBuffer = 0;

    while (offsetResult < result.length) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i += 1) {
        accum += buffer[i];
        count += 1;
      }
      result[offsetResult] = count ? accum / count : 0;
      offsetResult += 1;
      offsetBuffer = nextOffsetBuffer;
    }
    return result;
  }

  function encodeVoiceBlob(chunks, sourceSampleRate, targetSampleRate) {
    const merged = mergeChunks(chunks);
    const downsampled = downsampleBuffer(merged, sourceSampleRate, targetSampleRate);
    const buffer = new ArrayBuffer(44 + downsampled.length * 2);
    const view = new DataView(buffer);

    function writeString(offset, text) {
      for (let i = 0; i < text.length; i += 1) {
        view.setUint8(offset + i, text.charCodeAt(i));
      }
    }

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + downsampled.length * 2, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetSampleRate, true);
    view.setUint32(28, targetSampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, downsampled.length * 2, true);

    let offset = 44;
    downsampled.forEach((sample) => {
      const clipped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true);
      offset += 2;
    });

    return new Blob([buffer], { type: 'audio/wav' });
  }

  function updateRecorderBar() {
    const bar = document.getElementById('voiceRecorderBar');
    if (!bar) return;
    bar.classList.remove('hidden');
    bar.querySelector('.voice-recorder-time').textContent = formatDurationMs(Date.now() - state.recorder.startAt);
  }

  function setRecorderMessage(text, kind) {
    const bar = document.getElementById('voiceRecorderBar');
    if (!bar) return;
    bar.className = `voice-recorder-bar ${kind || ''}`;
    bar.classList.remove('hidden');
    bar.querySelector('.voice-recorder-text').textContent = tx(text);
    if (kind !== 'recording') {
      bar.querySelector('.voice-recorder-dot').classList.add('hidden');
      bar.querySelector('.voice-recorder-time').textContent = '';
      if (kind !== 'pending') {
        window.setTimeout(hideRecorderBar, 1800);
      }
    } else {
      bar.querySelector('.voice-recorder-dot').classList.remove('hidden');
    }
  }

  function hideRecorderBar() {
    const bar = document.getElementById('voiceRecorderBar');
    if (!bar) return;
    bar.className = 'voice-recorder-bar hidden';
    bar.querySelector('.voice-recorder-dot').classList.remove('hidden');
    bar.querySelector('.voice-recorder-text').textContent = tx('Recording...');
    bar.querySelector('.voice-recorder-time').textContent = '0:00';
  }

  function bootstrap() {
    ensureVoiceUi();
    syncAdminEntryVisibility();
    if (getBridge()?.getCurrentUser?.()) {
      ensureReady().catch(() => {});
    }
  }

  window.addEventListener('bananza:ready', () => {
    ensureReady().catch(() => {});
  });
  window.addEventListener('bananza:languagechange', () => {
    if (state.admin.settings && state.admin.options) {
      fillAdminForm();
      renderLastTest();
      syncProviderPanels();
    }
    applyLocalizedDom(document.getElementById('voiceAdminModal') || document);
    applyLocalizedDom(document.getElementById('voiceRecorderBar') || document);
    refreshVisibleVoiceRows();
    syncSendButtonState();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
