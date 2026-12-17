export interface CameraPlayback { mode: 'webrtc' | 'hls' | 'legacy'; iceServers: RTCIceServer[]; relayOnly: boolean; highQuality?: boolean }
interface RtcAnswer { sdp: string; session: string }
interface RtcApi {
  offer: (id: string, sdp: string, signal: AbortSignal) => Promise<RtcAnswer>;
  remove: (id: string, session: string) => Promise<unknown>;
  keepAlive?: (id: string, session: string) => Promise<unknown>;
}

// No global peer/session: every mounted viewer owns and disposes its connection.
// High quality starts an encoder that waits for a main stream key frame, so it gets a longer start window.
export function connectCameraRtc(id: string, playback: CameraPlayback, video: HTMLVideoElement, api: RtcApi, onFailure: () => void, startTimeoutMs = 12000) {
  const abort = new AbortController();
  const peer = new RTCPeerConnection({ iceServers: playback.iceServers, iceTransportPolicy: playback.relayOnly ? 'relay' : 'all' });
  let disposed = false, session: string | undefined, failureTimer: ReturnType<typeof setTimeout> | undefined;
  let leaseTimer: ReturnType<typeof setInterval> | undefined, stream: MediaStream | undefined;
  const fail = () => { if (!disposed) onFailure(); };
  peer.addTransceiver('video', { direction: 'recvonly' });
  peer.ontrack = event => { if (!disposed) { stream = event.streams[0] ?? new MediaStream([event.track]); video.srcObject = stream; void video.play().catch(fail); } };
  peer.onconnectionstatechange = () => {
    clearTimeout(failureTimer);
    if (peer.connectionState === 'failed') fail();
    else if (peer.connectionState === 'disconnected') failureTimer = setTimeout(fail, 3000);
  };
  const ready = (async () => {
    await peer.setLocalDescription(await peer.createOffer());
    if (disposed) return;
    await new Promise<void>((resolve, reject) => {
      if (peer.iceGatheringState === 'complete') return resolve();
      const finish = () => { clearTimeout(timer); peer.removeEventListener('icegatheringstatechange', changed); abort.signal.removeEventListener('abort', cancelled); };
      const changed = () => { if (peer.iceGatheringState === 'complete') { finish(); resolve(); } };
      const cancelled = () => { finish(); reject(new Error('disposed')); };
      const timer = setTimeout(() => { finish(); resolve(); }, 4500);
      peer.addEventListener('icegatheringstatechange', changed); abort.signal.addEventListener('abort', cancelled, { once: true });
    });
    if (disposed || !peer.localDescription?.sdp) return;
    const answer = await api.offer(id, peer.localDescription.sdp, abort.signal);
    session = answer.session;
    if (disposed) { await api.remove(id, session).catch(() => undefined); return; }
    await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    leaseTimer = setInterval(() => { if (!disposed && session && api.keepAlive) void api.keepAlive(id, session).catch(fail); }, 30000);
  })().catch(() => { if (!disposed) fail(); });
  const watchdog = setTimeout(() => { if (peer.connectionState !== 'connected' || video.readyState < 2) fail(); }, startTimeoutMs);
  return { peer, ready, dispose: () => {
    if (disposed) return;
    disposed = true; abort.abort(); clearTimeout(watchdog); clearTimeout(failureTimer); clearInterval(leaseTimer);
    peer.ontrack = null; peer.onconnectionstatechange = null; peer.close();
    // A renewal may already show the next connection's stream in this element; leave that playing.
    if (!stream || video.srcObject === stream) { video.pause(); video.srcObject = null; }
    if (session) void api.remove(id, session).catch(() => undefined);
  } };
}
