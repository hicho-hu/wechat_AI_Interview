function versionAtLeast(value, target) {
  const a = String(value || "").split(".").map(Number), b = target.split(".").map(Number);
  for (let n = 0; n < 3; n++) { if ((a[n] || 0) !== b[n]) return (a[n] || 0) > b[n]; }
  return true;
}
async function audioOptions() {
  let version = "", platform = "";
  try { const value = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync(); version = value.SDKVersion; platform = (wx.getDeviceInfo ? wx.getDeviceInfo() : value).platform; } catch (_) {}
  if (wx.setInnerAudioOption) wx.setInnerAudioOption({ mixWithOther: true, obeyMuteSwitch: false, speakerOn: true, fail() {} });
  if (versionAtLeast(version, "3.17.3")) return { duplex: true, options: { audioMode: "voiceChat", audioSource: "auto" } };
  let sources = [];
  if (wx.getAvailableAudioSources) {
    let timer;
    sources = await Promise.race([new Promise(resolve => wx.getAvailableAudioSources({ success: value => resolve(value.audioSources || []), fail: () => resolve([]) })), new Promise(resolve => { timer = setTimeout(() => resolve([]), 1000); })]);
    clearTimeout(timer);
  }
  if (platform === "android" && sources.includes("voice_communication")) return { duplex: true, options: { audioSource: "voice_communication" } };
  if (sources.includes("headsetMic")) return { duplex: true, options: { audioSource: "headsetMic" } };
  return { duplex: false, options: { audioSource: "auto" } };
}
module.exports = { audioOptions, versionAtLeast };
