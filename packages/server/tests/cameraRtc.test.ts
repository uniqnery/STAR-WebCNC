import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectCameraRtc } from '../../web/src/lib/cameraRtc';
class Peer {
  connectionState = 'new'; iceGatheringState = 'complete'; localDescription = { sdp: 'offer' };
  ontrack: any; onconnectionstatechange: any;
  addTransceiver = vi.fn(); createOffer = vi.fn(async () => ({ sdp: 'offer' }));
  setLocalDescription = vi.fn(async () => {}); setRemoteDescription = vi.fn(async () => {});
  close = vi.fn(() => { this.connectionState = 'closed'; });
}
let video: any, api: any, failed: ReturnType<typeof vi.fn>;
const playback = { mode: 'webrtc' as const, iceServers: [], relayOnly: false };
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('RTCPeerConnection', Peer); video = { pause: vi.fn(), play: vi.fn(async () => {}), srcObject: null, readyState: 0 }; api = { offer: vi.fn(async () => ({ sdp: 'answer', session: 'session' })), remove: vi.fn(async () => {}) }; failed = vi.fn(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('releases the peer, video and owned server session exactly once on unmount', async () => {
  const rtc = connectCameraRtc('cam', playback, video, api, failed); await rtc.ready;
  rtc.dispose(); rtc.dispose();
  expect(api.remove).toHaveBeenCalledTimes(1); expect(api.remove).toHaveBeenCalledWith('cam', 'session');
  expect(rtc.peer.close).toHaveBeenCalledTimes(1); expect(video.srcObject).toBeNull();
  await vi.advanceTimersByTimeAsync(13000); expect(failed).not.toHaveBeenCalled();
});
it('deletes a late server answer even when the viewer has already left', async () => {
  let answer: any; api.offer.mockImplementation(() => new Promise(r => { answer = r; }));
  const rtc = connectCameraRtc('cam', playback, video, api, failed);
  await vi.advanceTimersByTimeAsync(0); rtc.dispose(); answer({ sdp: 'late', session: 'late-session' }); await rtc.ready;
  expect(api.remove).toHaveBeenCalledWith('cam', 'late-session'); expect(rtc.peer.setRemoteDescription).not.toHaveBeenCalled();
});
it('falls back when ICE connects without a playable video frame', async () => {
  const rtc = connectCameraRtc('cam', playback, video, api, failed); await rtc.ready;
  (rtc.peer as any).connectionState = 'connected'; await vi.advanceTimersByTimeAsync(12000);
  expect(failed).toHaveBeenCalledOnce(); rtc.dispose();
});
it('tolerates a brief disconnect but falls back after a sustained disconnect', async () => {
  const rtc = connectCameraRtc('cam', playback, video, api, failed); await rtc.ready;
  const peer = rtc.peer as any; peer.connectionState = 'disconnected'; peer.onconnectionstatechange();
  await vi.advanceTimersByTimeAsync(2000); peer.connectionState = 'connected'; peer.onconnectionstatechange();
  await vi.advanceTimersByTimeAsync(1500); expect(failed).not.toHaveBeenCalled();
  peer.connectionState = 'disconnected'; peer.onconnectionstatechange(); await vi.advanceTimersByTimeAsync(3000);
  expect(failed).toHaveBeenCalledOnce(); rtc.dispose();
});
it('renews session ownership and stops renewal on disposal', async () => {
  api.keepAlive = vi.fn(async () => {}); video.readyState = 4;
  const rtc = connectCameraRtc('cam', playback, video, api, failed); await rtc.ready;
  (rtc.peer as any).connectionState = 'connected'; await vi.advanceTimersByTimeAsync(30000);
  expect(api.keepAlive).toHaveBeenCalledTimes(1); rtc.dispose();
  await vi.advanceTimersByTimeAsync(60000); expect(api.keepAlive).toHaveBeenCalledTimes(1);
});
