/// <reference path="./sammi.d.ts" />
function companion_handleMediaEvent(eventName, payload) {
	switch (eventName) {
		case 'media.lyric':
			SAMMI.setVariable('lyric', payload, 'companion-songreco');
			break;
		case 'media.lyrics':
			SAMMI.setVariable('lyrics', payload, 'companion-songreco');
			break;
		case 'media.details':
			SAMMI.setVariable('track', payload, 'companion-songreco').catch((e) => {
				console.error("SAMMI Failed to set track details variable", e);
			});
			break;
		case 'media.lyricCompound':
			SAMMI.setVariable('lyric_compound', payload, 'companion-songreco');
			break;
		default:
			console.warn("Unknown media event", eventName, payload);
			return;
	}
	SAMMI.triggerExt('companion-songreco');
}

function companion_handleTTSStatus(payload) {
	SAMMI.setVariable('status', payload, 'companion-tts');
	SAMMI.triggerExt('companion-tts');
}

function companion_handleSTTEvent(eventName, payload) {
	const key = eventName.slice('stt.'.length);
	SAMMI.setVariable(key, payload, 'companion-stt');
	SAMMI.triggerExt(`companion-${eventName}`, payload);
}

function companion_handleMemoryEvent(eventName, payload) {
	if (!payload || typeof payload !== 'object') return;
	if (eventName === 'memory.updated') {
		SAMMI.setVariable(payload.key, payload.value, 'companion-memory');
	} else if (eventName === 'memory.deleted') {
		SAMMI.setVariable(payload.key, null, 'companion-memory');
	}
	SAMMI.triggerExt('companion-memory', { event: eventName, ...payload });
}

function companion_main() {
	console.info("Bridge Connected, Loading Companion [Extension] v0.1.18-alpha");
	localStorage.setItem('companion_autoconnect', "true");

	const companionConnectButton = document.getElementById('companion-websocket-connect');
	const companionConnectStatus = document.getElementById('companion-websocket-status');
	if (!companionConnectButton || !companionConnectStatus) {
		SAMMI.alert("Companion [Extension] Error: missing UI elements");
		return;
	}

	const BACKOFF_MS = [1000, 2000, 5000, 15000];
	let ws = null;
	let reconnectTimer = null;
	let reconnectAttempt = 0;

	function scheduleReconnect() {
		if (reconnectTimer) return;
		if (localStorage.getItem('companion_autoconnect') !== "true") return;
		const delay = BACKOFF_MS[Math.min(reconnectAttempt, BACKOFF_MS.length - 1)];
		reconnectAttempt++;
		companionConnectStatus.innerText = `Retrying in ${Math.round(delay / 1000)}s...`;
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			connect();
		}, delay);
	}

	function connect() {
		if (reconnectTimer) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
		if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
			return ws;
		}

		const savedPort = localStorage.getItem('companion_port') ?? '19135';
		const savedHost = localStorage.getItem('companion_host') ?? 'localhost';
		const url = `ws://${savedHost}:${savedPort}`;

		let socket;
		try {
			socket = new WebSocket(url);
		} catch (err) {
			console.error('Companion WS construct failed:', err);
			companionConnectStatus.innerText = 'Error';
			scheduleReconnect();
			return null;
		}

		ws = socket;
		socket.addEventListener('open', () => {
			if (ws !== socket) return;
			console.info('Companion WS Open:', url);
			reconnectAttempt = 0;
			companionConnectButton.innerText = 'Disconnect';
			companionConnectStatus.innerText = 'Connected';
		});

		socket.addEventListener('close', () => {
			if (ws !== socket) return;
			console.info('Companion WS Closed');
			ws = null;
			companionConnectButton.innerText = 'Connect';
			companionConnectStatus.innerText = 'Waiting';
			scheduleReconnect();
		});

		socket.addEventListener('error', (err) => {
			console.warn('Companion WS Error:', err);
		});

		socket.addEventListener('message', (evt) => {
			if (typeof evt.data !== 'string') {
				console.warn('Ignored non-string packet', evt);
				return;
			}
			try {
				const parsed = JSON.parse(evt.data);
				if (!parsed || typeof parsed !== 'object') return;
				if (parsed.kind !== 'event' || typeof parsed.event !== 'string') return;

				const eventName = parsed.event;
				const payload = parsed.payload;

				if (eventName.startsWith('media.')) {
					companion_handleMediaEvent(eventName, payload);
					return;
				}
				if (eventName === 'tts.status') {
					companion_handleTTSStatus(payload);
					return;
				}
				if (eventName.startsWith('stt.')) {
					companion_handleSTTEvent(eventName, payload);
					return;
				}
				if (eventName === 'memory.updated' || eventName === 'memory.deleted') {
					companion_handleMemoryEvent(eventName, payload);
					return;
				}
				SAMMI.triggerExt(`companion-${eventName}`, payload);
			} catch (error) {
				console.warn('Error receiving Companion message:', error);
			}
		});

		return socket;
	}

	function sendCommand(action, payload, warnIfDisconnected = true) {
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			if (warnIfDisconnected) {
				SAMMI.alert(`Companion Not Connected, '${action}' Lost`);
			}
			return;
		}
		const packet = {
			version: 1,
			kind: 'command',
			action,
			...(payload !== undefined ? { payload } : {}),
		};
		ws.send(JSON.stringify(packet));
	}

	function parseJsonOrNull(raw) {
		if (typeof raw !== 'string') return raw;
		try {
			return JSON.parse(raw);
		} catch (e) {
			console.warn('Failed to parse JSON payload:', raw, e);
			return null;
		}
	}

	connect();

	companionConnectButton.addEventListener('pointerdown', () => {
		if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
			localStorage.setItem('companion_autoconnect', "false");
			if (reconnectTimer) {
				clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
			ws.close();
		} else {
			localStorage.setItem('companion_autoconnect', "true");
			reconnectAttempt = 0;
			connect();
		}
	});

	/* TTS */
	sammiclient.on('Companion: TTS Request', (payload) => {
		sendCommand('tts.speak', { text: String(payload.Data.text ?? '') });
	});
	sammiclient.on('Companion: TTS Request (Consistent)', (payload) => {
		sendCommand('tts.speak', {
			text: String(payload.Data.text ?? ''),
			key: String(payload.Data.key ?? ''),
		});
	});
	sammiclient.on('Companion: TTS Request (Select Voice)', (payload) => {
		sendCommand('tts.speak', {
			text: String(payload.Data.text ?? ''),
			voice: String(payload.Data.voice ?? ''),
		});
	});
	sammiclient.on('Companion: TTS Skip', () => sendCommand('tts.skip'));
	sammiclient.on('Companion: TTS Queue Continue', () => sendCommand('tts.resume'));
	sammiclient.on('Companion: TTS Queue Pause', () => sendCommand('tts.pause'));
	sammiclient.on('Companion: TTS Rate', (payload) => {
		const rate = Number(payload.Data.text);
		if (Number.isFinite(rate)) sendCommand('tts.setRate', { rate });
	});
	sammiclient.on('Companion: TTS Volume', (payload) => {
		const volume = Number(payload.Data.text);
		if (Number.isFinite(volume)) sendCommand('tts.setVolume', { volume });
	});

	/* STT */
	sammiclient.on('Companion: STT Start', () => sendCommand('stt.start', undefined, false));
	sammiclient.on('Companion: STT Stop', () => sendCommand('stt.stop', undefined, false));
	sammiclient.on('Companion: STT Clear', () => sendCommand('stt.clear', undefined, false));

	/* Memory */
	sammiclient.on('Companion: Set Memory', (payload) => {
		const { key, value, scope } = payload.Data;
		sendCommand('memory.set', { key, value, scope: scope || 'SHORT' }, false);
	});
	sammiclient.on('Companion: Get Memory', (payload) => {
		const { key, scope } = payload.Data;
		sendCommand('memory.get', { key, scope: scope || 'SHORT' }, false);
	});
	sammiclient.on('Companion: Delete Memory', (payload) => {
		const { key, scope } = payload.Data;
		sendCommand('memory.delete', { key, scope: scope || 'SHORT' }, false);
	});

	/* Soundboard */
	sammiclient.on('Companion: Soundboard Play', (payload) => {
		sendCommand('soundboard.play', { name: String(payload.Data.name ?? '') }, false);
	});
	sammiclient.on('Companion: Soundboard Stop', () => sendCommand('soundboard.stop', undefined, false));
	sammiclient.on('Companion: Soundboard Volume', (payload) => {
		const volume = Number(payload.Data.volume);
		if (Number.isFinite(volume)) sendCommand('soundboard.setVolume', { volume }, false);
	});

	/* Twitch */
	sammiclient.on('Companion: Twitch Send Chat', (payload) => {
		sendCommand('twitch.sendChat', {
			channel: String(payload.Data.channel ?? ''),
			message: String(payload.Data.message ?? ''),
		}, false);
	});
	sammiclient.on('Companion: Twitch Moderation', (payload) => {
		const data = parseJsonOrNull(payload.Data.payload);
		if (data) sendCommand('twitch.moderation', data, false);
	});
	sammiclient.on('Companion: Twitch Channel', (payload) => {
		const data = parseJsonOrNull(payload.Data.payload);
		if (data) sendCommand('twitch.channel', data, false);
	});
	sammiclient.on('Companion: Twitch Interaction', (payload) => {
		const data = parseJsonOrNull(payload.Data.payload);
		if (data) sendCommand('twitch.interaction', data, false);
	});

	SAMMI.alert("Companion Ready");
}
