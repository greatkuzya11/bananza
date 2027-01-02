const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAppDom,
  installAppBridge,
  loadBrowserScript,
  loadBrowserScripts,
} = require('../support/domHarness');

const VIDEO_NOTE_SCRIPTS = [
  'public/js/video-notes/video-note-shapes.js',
  'public/js/video-notes/VideoShapeRegistry.js',
  'public/js/video-notes/AudioNoteRecorderAdapter.js',
  'public/js/video-notes/VideoNoteRecorder.js',
  'public/js/video-notes/VideoNoteRenderer.js',
  'public/js/video-notes/MediaNoteComposerController.js',
  'public/js/video-notes/VideoNoteAdminSettings.js',
  'public/js/video-notes/VideoNoteFeature.js',
];

function createPointerEvent(window, type, {
  pointerType = 'mouse',
  pointerId = 1,
  button = 0,
  clientX = 0,
  clientY = 0,
} = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerType: { configurable: true, value: pointerType },
    pointerId: { configurable: true, value: pointerId },
    button: { configurable: true, value: button },
    clientX: { configurable: true, value: clientX },
    clientY: { configurable: true, value: clientY },
  });
  return event;
}

function waitForWindowTimer(window) {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

function setupMediaNoteController({ holdDelayMs = 1000 } = {}) {
  const dom = createAppDom();
  const bridge = installAppBridge(dom);
  loadBrowserScript(dom, 'public/js/video-notes/MediaNoteComposerController.js');

  const sendBtn = dom.window.document.getElementById('sendBtn');
  sendBtn.classList.add('voice-enabled', 'is-mic-mode');

  dom.window.BananzaVoiceHooks = {
    getFeatures() {
      return {
        __loaded: true,
        voice_notes_enabled: true,
        video_notes_enabled: true,
      };
    },
  };

  const calls = {
    audioStart: 0,
    audioStop: 0,
    audioCancel: 0,
  };
  let audioRecording = false;

  const audioAdapter = {
    canUseGesture() {
      return true;
    },
    isRecording() {
      return audioRecording;
    },
    async start() {
      calls.audioStart += 1;
      audioRecording = true;
    },
    async stopAndSend() {
      calls.audioStop += 1;
      audioRecording = false;
    },
    async cancel() {
      calls.audioCancel += 1;
      audioRecording = false;
    },
  };
  const videoRecorder = {
    isRecording() {
      return false;
    },
  };

  const controller = new dom.window.BananzaVideoNotes.MediaNoteComposerController({
    bridge,
    audioAdapter,
    videoRecorder,
  });
  controller.holdDelayMs = holdDelayMs;
  controller.init();

  return {
    dom,
    bridge,
    controller,
    sendBtn,
    msgInput: dom.window.document.getElementById('msgInput'),
    inputArea: dom.window.document.querySelector('.input-area'),
    calls,
    isAudioRecording: () => audioRecording,
  };
}

test('video note scripts bootstrap namespaces and bridge hooks in index order', () => {
  const dom = createAppDom();
  installAppBridge(dom);
  let voiceRefreshCalls = 0;
  dom.window.BananzaVoiceHooks = {
    refreshComposerState() {
      voiceRefreshCalls += 1;
    },
    canUseGesture() {
      return true;
    },
    isRecording() {
      return false;
    },
  };

  loadBrowserScripts(dom, VIDEO_NOTE_SCRIPTS);
  dom.window.dispatchEvent(new dom.window.Event('bananza:ready'));

  assert.ok(dom.window.BananzaVideoNotes);
  assert.equal(typeof dom.window.BananzaVideoNotes.VideoShapeRegistry, 'function');
  assert.equal(typeof dom.window.BananzaMediaNoteHooks.ownsComposer, 'function');
  assert.equal(dom.window.BananzaMediaNoteHooks.ownsComposer(), true);
  assert.equal(typeof dom.window.BananzaVideoNoteHooks.renderAttachment, 'function');
  assert.ok(voiceRefreshCalls >= 1);
});

test('media note hold stays armed after pointerleave and finishes on document pointerup', () => {
  const { dom, controller, sendBtn } = setupMediaNoteController();

  sendBtn.dispatchEvent(createPointerEvent(dom.window, 'pointerdown', { pointerId: 7 }));
  assert.equal(sendBtn.classList.contains('is-hold-armed'), true);

  sendBtn.dispatchEvent(createPointerEvent(dom.window, 'pointerleave', { pointerId: 7 }));
  assert.equal(sendBtn.classList.contains('is-hold-armed'), true);

  dom.window.document.dispatchEvent(createPointerEvent(dom.window, 'pointerup', { pointerId: 7 }));
  assert.equal(sendBtn.classList.contains('is-hold-armed'), false);
  assert.equal(controller.mode, 'video');
});

test('media note long hold stops and sends when pointerup lands outside the button', async () => {
  const { dom, sendBtn, calls, isAudioRecording } = setupMediaNoteController({ holdDelayMs: 0 });

  sendBtn.dispatchEvent(createPointerEvent(dom.window, 'pointerdown', { pointerId: 8 }));
  await waitForWindowTimer(dom.window);
  assert.equal(calls.audioStart, 1);
  assert.equal(isAudioRecording(), true);

  dom.window.document.body.dispatchEvent(createPointerEvent(dom.window, 'pointerup', { pointerId: 8 }));
  await waitForWindowTimer(dom.window);
  assert.equal(calls.audioStop, 1);
  assert.equal(isAudioRecording(), false);
});

test('media note pointercancel cancels pending and active hold gestures', async () => {
  {
    const { dom, sendBtn, calls } = setupMediaNoteController();
    sendBtn.dispatchEvent(createPointerEvent(dom.window, 'pointerdown', { pointerId: 9 }));
    dom.window.document.body.dispatchEvent(createPointerEvent(dom.window, 'pointercancel', { pointerId: 9 }));
    assert.equal(sendBtn.classList.contains('is-hold-armed'), false);
    assert.equal(calls.audioStart, 0);
  }

  {
    const { dom, sendBtn, calls, isAudioRecording } = setupMediaNoteController({ holdDelayMs: 0 });
    sendBtn.dispatchEvent(createPointerEvent(dom.window, 'pointerdown', { pointerId: 10 }));
    await waitForWindowTimer(dom.window);
    assert.equal(calls.audioStart, 1);
    assert.equal(isAudioRecording(), true);

    dom.window.document.body.dispatchEvent(createPointerEvent(dom.window, 'pointercancel', { pointerId: 10 }));
    await waitForWindowTimer(dom.window);
    assert.equal(calls.audioCancel, 1);
    assert.equal(isAudioRecording(), false);
  }
});

test('media note expanded start zone avoids the message input', () => {
  const { dom, sendBtn, msgInput, inputArea } = setupMediaNoteController();
  sendBtn.getBoundingClientRect = () => ({
    left: 100,
    top: 100,
    right: 144,
    bottom: 144,
    width: 44,
    height: 44,
  });

  msgInput.dispatchEvent(createPointerEvent(dom.window, 'pointerdown', {
    pointerId: 11,
    clientX: 96,
    clientY: 122,
  }));
  assert.equal(sendBtn.classList.contains('is-hold-armed'), false);

  inputArea.dispatchEvent(createPointerEvent(dom.window, 'pointerdown', {
    pointerId: 12,
    clientX: 152,
    clientY: 122,
  }));
  assert.equal(sendBtn.classList.contains('is-hold-armed'), true);

  dom.window.document.body.dispatchEvent(createPointerEvent(dom.window, 'pointercancel', { pointerId: 12 }));
});

test('video note admin settings adds separate admin entry and loads form values', async () => {
  const dom = createAppDom();
  installAppBridge(dom, {
    async api(url) {
      assert.equal(url, '/api/admin/video-note-settings');
      return {
        settings: {
          video_notes_enabled: true,
          video_note_default_shape_id: 'circle',
          video_note_transcription_mode: 'auto',
          video_note_transcription_provider: 'openai',
          video_note_max_duration_ms: 45000,
        },
        options: {
          shapes: [{ value: 'banana-fat', label: 'Banana' }, { value: 'circle', label: 'Circle' }],
          transcription_modes: [{ value: 'manual', label: 'Manual' }, { value: 'auto', label: 'Automatic' }, { value: 'off', label: 'Disabled' }],
          providers: [{ value: 'voice', label: 'Use voice provider' }, { value: 'openai', label: 'OpenAI' }, { value: 'deepseek', label: 'DeepSeek ASR' }],
        },
        voice_provider: 'deepseek',
        has_deepseek_key: false,
      };
    },
  });

  loadBrowserScript(dom, 'public/js/video-notes/VideoNoteAdminSettings.js');
  dom.window.dispatchEvent(new dom.window.Event('bananza:ready'));

  const button = dom.window.document.getElementById('settingsVideoNotePanel');
  assert.ok(button);
  assert.equal(button.classList.contains('hidden'), false);
  assert.equal(button.textContent.startsWith(`${String.fromCodePoint(0x1F3AC)} `), true);
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(dom.window.document.getElementById('videoNoteAdminModal').classList.contains('hidden'), false);
  assert.equal(dom.window.document.getElementById('videoNoteDefaultShape').value, 'circle');
  assert.equal(dom.window.document.getElementById('videoNoteTranscriptionMode').value, 'auto');
  assert.equal(dom.window.document.getElementById('videoNoteTranscriptionProvider').value, 'openai');
  assert.equal(dom.window.document.getElementById('videoNoteMaxDurationMs').value, '45000');
  const provider = dom.window.document.getElementById('videoNoteTranscriptionProvider');
  const info = dom.window.document.getElementById('videoNoteDeepSeekInfo');
  assert.equal(info.classList.contains('hidden'), true);
  for (const value of ['voice', 'deepseek']) {
    provider.value = value;
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(info.classList.contains('hidden'), false);
  }
  const mode = dom.window.document.getElementById('videoNoteTranscriptionMode');
  mode.value = 'off';
  mode.dispatchEvent(new dom.window.Event('change'));
  assert.equal(provider.disabled, true);
  assert.equal(info.classList.contains('hidden'), true);
});

test('video note feature settings reflect public feature flags', () => {
  const dom = createAppDom();
  installAppBridge(dom);
  dom.window.BananzaVoiceHooks = {
    refreshComposerState() {},
    canUseGesture() {
      return true;
    },
    isRecording() {
      return false;
    },
    getFeatures() {
      return {
        video_note_default_shape_id: 'circle',
        video_note_max_duration_ms: 60000,
      };
    },
  };

  loadBrowserScripts(dom, VIDEO_NOTE_SCRIPTS);
  dom.window.dispatchEvent(new dom.window.Event('bananza:ready'));

  const settings = dom.window.BananzaVideoNotes.getVideoNoteFeatureSettings();
  assert.equal(settings.defaultShapeId, 'circle');
  assert.equal(settings.maxDurationMs, 60000);
});

test('video note renderer produces attachment markup with expected controls', () => {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/video-notes/video-note-shapes.js');
  loadBrowserScript(dom, 'public/js/video-notes/VideoShapeRegistry.js');
  loadBrowserScript(dom, 'public/js/video-notes/VideoNoteRenderer.js');

  const ns = dom.window.BananzaVideoNotes;
  const registry = new ns.VideoShapeRegistry(ns.shapePresets);
  const renderer = new ns.VideoNoteRenderer({
    bridge: installAppBridge(dom),
    shapeRegistry: registry,
  });

  const html = renderer.renderAttachment({
    id: 71,
    is_video_note: true,
    file_stored: 'video.webm',
    file_mime: 'video/webm',
    file_poster_available: true,
    video_note_shape_id: 'banana-fat',
  });

  assert.ok(html.includes('video-note-stage'));
  assert.ok(html.includes('video-note-shape-toggle-btn'));
  assert.ok(html.includes('/uploads/video.webm/preview'));
  assert.ok(html.includes('/uploads/video.webm/poster'));
});

test('video note viewer opens without autoplay', (t) => {
  const dom = createAppDom();
  const bridge = installAppBridge(dom);
  loadBrowserScript(dom, 'public/js/video-notes/VideoNoteViewer.js');

  let playCalls = 0;
  const originalPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function play() {
    playCalls += 1;
    return Promise.resolve();
  };
  t.after(() => {
    dom.window.HTMLMediaElement.prototype.play = originalPlay;
  });

  const ns = dom.window.BananzaVideoNotes;
  const viewer = new ns.VideoNoteViewer({
    bridge,
    shapeRegistry: {
      snapshotFromMessage() {
        return null;
      },
      getMaskUrl() {
        return '';
      },
    },
  });

  viewer.open({
    id: 72,
    file_stored: 'video.webm',
    file_poster_available: true,
    transcription_text: 'Привет',
  });

  assert.ok(viewer.root);
  assert.equal(viewer.root.classList.contains('hidden'), false);
  assert.match(viewer.videoEl.src, /\/uploads\/video\.webm\/preview$/);
  assert.match(viewer.videoEl.getAttribute('poster') || '', /\/uploads\/video\.webm\/poster$/);
  assert.equal(viewer.captionEl.textContent, 'Привет');
  assert.equal(playCalls, 0);
});
