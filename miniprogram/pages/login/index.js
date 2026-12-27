const api = require("../../utils/api.js");
const consent = require("../../utils/consent.js");
const pending = require("../../utils/wechatRegistration.js");
const config = require("../../config/index.js");
const { ensurePrivacy } = require("../../utils/permissions.js");
Page({
  data: {
    development: config.enableDevLogin,
    accepted: false,
    nickname: "面试练习者",
    step: "wechat",
    phone: "",
    code: "",
    phoneValid: false,
    seconds: 0,
    loading: false,
    sending: false,
    error: "",
    notice: "",
    wechatUnavailable: false,
    existingPhone: false,
  },
  onLoad() {
    if (pending.current()) this.setData({ step: "phone" });
  },
  onShow() {
    this.tick();
  },
  onHide() {
    this.stopTimer();
  },
  onUnload() {
    this.stopTimer();
  },
  toggle() {
    this.setData({ accepted: !this.data.accepted, error: "" });
  },
  input(e) {
    this.setData({ nickname: e.detail.value });
  },
  inputPhone(e) {
    const phone = e.detail.value.replace(/\D/g, "").slice(0, 11);
    if (phone !== this.data.phone) {
      this.smsProof = null;
      this.sendAttempt = null;
    }
    this.setData({
      phone,
      code: "",
      phoneValid: /^1[3-9]\d{9}$/.test(phone),
      error: "",
      notice: "",
    });
  },
  inputCode(e) {
    this.setData({
      code: e.detail.value.replace(/\D/g, "").slice(0, 6),
      error: "",
    });
  },
  policy(e) {
    wx.navigateTo({
      url: "/pages/policy/index?type=" + e.currentTarget.dataset.type,
    });
  },
  connection() {
    wx.navigateTo({ url: "/pages/settings/index" });
  },
  stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  },
  tick() {
    const seconds = Math.max(
      0,
      Math.ceil(((this.resendAt || 0) - Date.now()) / 1000),
    );
    this.setData({ seconds });
    if (!seconds) this.stopTimer();
    else if (!this.timer) this.timer = setInterval(() => this.tick(), 1000);
  },
  restartWechat() {
    if (this.data.loading || this.data.sending) return;
    pending.clear();
    this.stopTimer();
    this.smsProof = this.loginAttempt = this.registerAttempt = null;
    this.resendAt = 0;
    this.setData({
      step: "wechat",
      phone: "",
      code: "",
      phoneValid: false,
      seconds: 0,
      error: "",
      notice: "",
    });
  },
  agreement() {
    if (this.data.accepted) return true;
    this.setData({ error: "请先阅读并同意用户协议、隐私政策与AI处理说明" });
    return false;
  },
  async finish(result) {
    api.saveSession(result);
    require("../../utils/sharing.js")
      .claim()
      .catch(() => {});
    try {
      if (!result.consents_recorded)
        await consent.grant(["PRIVACY", "TERMS", "AI_PROCESSING"]);
    } catch (error) {
      api.clearSession();
      throw error;
    }
    pending.clear();
    this.stopTimer();
    if (result.is_new_user === true) {
      wx.redirectTo({ url: "/pages/account/index?onboarding=1" });
      return;
    }
    wx.showToast({ title: "登录成功", icon: "success" });
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.switchTab({ url: "/pages/home/index" });
  },
  async login(e) {
    if (this.data.loading || !this.agreement()) return;
    const dev = !!(e && e.currentTarget && e.currentTarget.dataset.dev);
    if (dev && !config.enableDevLogin) return;
    this.setData({ loading: true, error: "" });
    try {
      let result;
      if (dev) {
        let identity = wx.getStorageSync("interviewer.device");
        if (!identity) {
          identity = "wechat-mini-" + api.nonce();
          wx.setStorageSync("interviewer.device", identity);
        }
        result = await api.post(
          "/auth/dev-login",
          { identity, nickname: this.data.nickname },
          { auth: false },
        );
      } else {
        await ensurePrivacy("微信登录与手机号注册");
        if (!this.loginAttempt) {
          const credentials = await new Promise((resolve, reject) =>
            wx.login({
              success: resolve,
              fail: () => reject(new Error("微信登录失败，请重试")),
            }),
          );
          if (!credentials.code) throw new Error("未取得微信登录凭证");
          this.loginAttempt = {
            code: credentials.code,
            key: "wx-login-" + api.nonce(),
          };
        }
        result = await api.post(
          "/auth/wechat-login",
          { code: this.loginAttempt.code, nickname: this.data.nickname },
          { auth: false, key: this.loginAttempt.key },
        );
        this.loginAttempt = null;
      }
      if (result.requires_phone_registration) {
        api.clearSession();
        pending.remember(result);
        this.setData({
          step: "phone",
          wechatUnavailable: false,
          notice: "验证手机号后，小程序与Web共用账号、面试记录和权益。",
        });
      } else await this.finish(result);
    } catch (error) {
      if (!["NETWORK_ERROR", "AUTH_WECHAT_PROCESSING"].includes(error.code))
        this.loginAttempt = null;
      const wechatUnavailable = error.code === "AUTH_WECHAT_NOT_CONFIGURED";
      this.setData({
        wechatUnavailable,
        error: wechatUnavailable
          ? this.data.development
            ? "当前后端尚未配置微信登录，开发调试可使用下方的开发体验登录。"
            : "微信登录暂未配置完成，请稍后重试。"
          : error.message,
      });
    } finally {
      this.setData({ loading: false });
    }
  },
  async sendCode() {
    if (
      this.data.sending ||
      this.data.loading ||
      this.data.seconds ||
      !this.agreement()
    )
      return;
    if (!this.data.phoneValid) {
      this.setData({ error: "请输入有效的中国大陆手机号" });
      return;
    }
    const registration = pending.current();
    if (!registration) {
      this.restartWechat();
      this.setData({ error: "微信登录凭证已过期，请重新授权" });
      return;
    }
    const body = {
      registration_ticket: registration.ticket,
      phone: this.data.phone,
      agreed: true,
    };
    const fingerprint = JSON.stringify(body);
    if (!this.sendAttempt || this.sendAttempt.fingerprint !== fingerprint)
      this.sendAttempt = { fingerprint, key: "wx-phone-code-" + api.nonce() };
    this.setData({ sending: true, error: "" });
    try {
      const result = await api.post("/auth/wechat-phone-code", body, {
        auth: false,
        key: this.sendAttempt.key,
      });
      this.smsProof = { phone: body.phone, challengeId: result.challenge_id };
      this.sendAttempt = null;
      this.resendAt = Date.now() + result.resend_after * 1000;
      this.tick();
      this.setData({
        existingPhone: result.purpose === "LOGIN",
        notice: result.message || "验证码已提交发送，请留意短信",
      });
    } catch (error) {
      if (error.code !== "NETWORK_ERROR") this.sendAttempt = null;
      if (error.code === "AUTH_WECHAT_EXPIRED") {
        pending.clear();
        this.setData({ step: "wechat" });
      }
      this.setData({ error: error.message });
    } finally {
      this.setData({ sending: false });
    }
  },
  async registerPhone() {
    if (this.data.loading || !this.agreement()) return;
    const registration = pending.current();
    if (!registration) {
      this.restartWechat();
      this.setData({ error: "微信注册凭证已过期，请重新授权" });
      return;
    }
    if (
      !this.smsProof ||
      this.smsProof.phone !== this.data.phone ||
      !/^\d{6}$/.test(this.data.code)
    ) {
      this.setData({ error: "请先获取验证码，再填写6位短信验证码" });
      return;
    }
    const body = {
      registration_ticket: registration.ticket,
      phone: this.data.phone,
      challenge_id: this.smsProof.challengeId,
      code: this.data.code,
      agreed: true,
      policy_version: config.policyVersion,
      nickname: this.data.nickname,
      invite_code:
        require("../../utils/sharing.js").pending()?.inviteCode || undefined,
    };
    const fingerprint = JSON.stringify(body);
    if (
      !this.registerAttempt ||
      this.registerAttempt.fingerprint !== fingerprint
    )
      this.registerAttempt = {
        fingerprint,
        key: "wx-phone-register-" + api.nonce(),
      };
    this.setData({ loading: true, error: "" });
    try {
      await this.finish(
        await api.post("/auth/wechat-phone-register", body, {
          auth: false,
          key: this.registerAttempt.key,
        }),
      );
    } catch (error) {
      if (
        error.code === "AUTH_WECHAT_EXPIRED" ||
        error.code === "WECHAT_ALREADY_BOUND"
      ) {
        pending.clear();
        this.setData({ step: "wechat" });
      }
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
