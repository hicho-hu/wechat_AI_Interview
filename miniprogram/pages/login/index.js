const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const consent = require("../../utils/consent.js");
const pending = require("../../utils/wechatRegistration.js");
const config = require("../../config/index.js");
const { ensurePrivacy } = require("../../utils/permissions.js");
Page(sharePage({
  data: {
    development: config.enableDevLogin,
    loginMode: "WECHAT",
    otherMethodsOpen: false,
    password: "",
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
  update(value) {
    if (this._alive !== false) this.setData(value);
  },
  onLoad() {
    this._alive = true;
    if (pending.current()) this.update({ step: "phone" });
  },
  onShow() {
    this.tick();
  },
  onHide() {
    this.stopTimer();
  },
  onUnload() {
    this._alive = false;
    this.phoneAuthAttempt = this.phoneSendAttempt = null;
    this.stopTimer();
  },
  toggle() {
    this.update({ accepted: !this.data.accepted, error: "" });
  },
  input(e) {
    this.update({ nickname: e.detail.value });
  },
  inputPhone(e) {
    const phone = e.detail.value.replace(/\D/g, "").slice(0, 11);
    if (phone !== this.data.phone) {
      this.smsProof =
        this.phoneProof =
        this.phoneSendAttempt =
        this.phoneAuthAttempt =
          null;
      this.sendAttempt = null;
    }
    this.update({
      phone,
      code: "",
      phoneValid: /^1[3-9]\d{9}$/.test(phone),
      error: "",
      notice: "",
    });
  },
  inputCode(e) {
    this.update({
      code: e.detail.value.replace(/\D/g, "").slice(0, 6),
      error: "",
    });
  },
  inputPassword(e) {
    this.update({ password: e.detail.value.slice(0, 128), error: "" });
  },
  toggleMethods() {
    if (this.data.loading || this.data.sending) return;
    this.update({ otherMethodsOpen: !this.data.otherMethodsOpen });
  },
  switchMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (
      this.data.loading ||
      this.data.sending ||
      !["WECHAT", "REGISTER", "PASSWORD", "SMS"].includes(mode)
    )
      return;
    if (mode === this.data.loginMode) {
      this.update({ otherMethodsOpen: false });
      return;
    }
    pending.clear();
    this.stopTimer();
    this.resendAt = 0;
    this.phoneProof =
      this.phoneSendAttempt =
      this.phoneAuthAttempt =
      this.smsProof =
      this.loginAttempt =
        null;
    this.update({
      loginMode: mode,
      otherMethodsOpen: false,
      step: "wechat",
      code: "",
      password: "",
      seconds: 0,
      error: "",
      notice: "",
    });
  },
  async sendPhoneCode() {
    if (
      this.data.sending ||
      this.data.loading ||
      this.data.seconds ||
      !this.agreement()
    )
      return;
    if (!this.data.phoneValid) {
      this.update({ error: "请输入有效的中国大陆手机号" });
      return;
    }
    const mode = this.data.loginMode;
    if (!["SMS", "REGISTER"].includes(mode)) return;
    const body = {
      phone: this.data.phone,
      purpose: mode === "REGISTER" ? "REGISTER" : "LOGIN",
      agreed: true,
    };
    const fingerprint = JSON.stringify(body);
    if (
      !this.phoneSendAttempt ||
      this.phoneSendAttempt.fingerprint !== fingerprint
    )
      this.phoneSendAttempt = { fingerprint, key: "mini-sms-" + api.nonce() };
    this.update({ sending: true, error: "" });
    try {
      const result = await api.post("/auth/sms-code", body, {
        auth: false,
        key: this.phoneSendAttempt.key,
      });
      if (this._alive === false) return;
      this.phoneProof = {
        phone: body.phone,
        mode,
        challengeId: result.challenge_id,
      };
      this.phoneSendAttempt = null;
      this.resendAt = Date.now() + result.resend_after * 1000;
      this.tick();
      this.update({ notice: result.message || "验证码已发送，请留意短信" });
    } catch (error) {
      if (error.code !== "NETWORK_ERROR") this.phoneSendAttempt = null;
      this.update({ error: error.message });
    } finally {
      this.update({ sending: false });
    }
  },
  async phoneSubmit() {
    if (this.data.loading || this.data.sending || !this.agreement()) return;
    const mode = this.data.loginMode,
      phone = this.data.phone;
    if (!this.data.phoneValid) {
      this.update({ error: "请输入有效的中国大陆手机号" });
      return;
    }
    if (mode === "PASSWORD" && !this.data.password) {
      this.update({ error: "请输入登录密码" });
      return;
    }
    if (
      mode === "REGISTER" &&
      this.data.password &&
      this.data.password.length < 10
    ) {
      this.update({
        error: "登录密码至少需要10个字符，也可留空使用验证码登录",
      });
      return;
    }
    let body = { phone, agreed: true };
    const paths = {
      REGISTER: "/auth/phone-register",
      SMS: "/auth/phone-login",
      PASSWORD: "/auth/phone-password-login",
    };
    if (!paths[mode]) return;
    if (mode === "PASSWORD") body.password = this.data.password;
    else {
      if (
        !this.phoneProof ||
        this.phoneProof.phone !== phone ||
        this.phoneProof.mode !== mode ||
        !/^\d{6}$/.test(this.data.code)
      ) {
        this.update({ error: "请获取当前方式的验证码，并填写6位验证码" });
        return;
      }
      body = {
        ...body,
        challenge_id: this.phoneProof.challengeId,
        code: this.data.code,
      };
      if (mode === "REGISTER")
        body = {
          ...body,
          nickname: this.data.nickname,
          password: this.data.password || undefined,
          invite_code:
            require("../../utils/sharing.js").pending()?.inviteCode ||
            undefined,
        };
    }
    const fingerprint = JSON.stringify({ mode, body });
    if (
      !this.phoneAuthAttempt ||
      this.phoneAuthAttempt.fingerprint !== fingerprint
    )
      this.phoneAuthAttempt = {
        fingerprint,
        key: "mini-phone-auth-" + api.nonce(),
      };
    this.update({ loading: true, error: "" });
    try {
      const result = await api.post(paths[mode], body, {
        auth: false,
        key: this.phoneAuthAttempt.key,
      });
      await this.finish({
        ...result,
        ...(mode === "REGISTER" ? { is_new_user: true } : {}),
      });
      this.phoneAuthAttempt = null;
      this.update({ password: "", code: "" });
    } catch (error) {
      this.update({ error: error.message });
    } finally {
      this.update({ loading: false });
    }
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
    if (this._alive === false) {
      this.stopTimer();
      return;
    }
    const seconds = Math.max(
      0,
      Math.ceil(((this.resendAt || 0) - Date.now()) / 1000),
    );
    this.update({ seconds });
    if (!seconds) this.stopTimer();
    else if (!this.timer) this.timer = setInterval(() => this.tick(), 1000);
  },
  restartWechat() {
    if (this.data.loading || this.data.sending) return;
    pending.clear();
    this.stopTimer();
    this.smsProof = this.loginAttempt = this.registerAttempt = null;
    this.resendAt = 0;
    this.update({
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
    this.update({ error: "请先阅读并同意用户协议、隐私政策与AI处理说明" });
    return false;
  },
  async finish(result) {
    if (this._alive === false) return;
    api.saveSession(result);
    try {
      if (!result.consents_recorded)
        await consent.grant(["PRIVACY", "TERMS", "AI_PROCESSING"]);
    } catch (error) {
      api.clearSession();
      throw error;
    }
    require("../../utils/sharing.js").completeAttribution().catch(() => {});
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
    this.update({ loading: true, error: "" });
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
      if (this._alive === false) return;
      if (result.requires_phone_registration) {
        api.clearSession();
        pending.remember(result);
        this.update({
          step: "phone",
          wechatUnavailable: false,
          notice: "验证手机号后，小程序与Web共用账号、面试记录和权益。",
        });
      } else await this.finish(result);
    } catch (error) {
      if (!["NETWORK_ERROR", "AUTH_WECHAT_PROCESSING"].includes(error.code))
        this.loginAttempt = null;
      const wechatUnavailable = error.code === "AUTH_WECHAT_NOT_CONFIGURED";
      this.update({
        wechatUnavailable,
        error: wechatUnavailable
          ? this.data.development
            ? "微信登录暂未配置，开发调试可展开“其他登录方式”使用开发体验登录。"
            : "微信登录暂未配置完成，请稍后重试。"
          : error.message,
      });
    } finally {
      this.update({ loading: false });
    }
  },
  async sendCode() {
    if (this.data.loginMode !== "WECHAT") return this.sendPhoneCode();
    if (
      this.data.sending ||
      this.data.loading ||
      this.data.seconds ||
      !this.agreement()
    )
      return;
    if (!this.data.phoneValid) {
      this.update({ error: "请输入有效的中国大陆手机号" });
      return;
    }
    const registration = pending.current();
    if (!registration) {
      this.restartWechat();
      this.update({ error: "微信登录凭证已过期，请重新授权" });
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
    this.update({ sending: true, error: "" });
    try {
      const result = await api.post("/auth/wechat-phone-code", body, {
        auth: false,
        key: this.sendAttempt.key,
      });
      if (this._alive === false) return;
      this.smsProof = { phone: body.phone, challengeId: result.challenge_id };
      this.sendAttempt = null;
      this.resendAt = Date.now() + result.resend_after * 1000;
      this.tick();
      this.update({
        existingPhone: result.purpose === "LOGIN",
        notice: result.message || "验证码已提交发送，请留意短信",
      });
    } catch (error) {
      if (error.code !== "NETWORK_ERROR") this.sendAttempt = null;
      if (error.code === "AUTH_WECHAT_EXPIRED") {
        pending.clear();
        this.update({ step: "wechat" });
      }
      this.update({ error: error.message });
    } finally {
      this.update({ sending: false });
    }
  },
  async registerPhone() {
    if (this.data.loading || !this.agreement()) return;
    const registration = pending.current();
    if (!registration) {
      this.restartWechat();
      this.update({ error: "微信注册凭证已过期，请重新授权" });
      return;
    }
    if (
      !this.smsProof ||
      this.smsProof.phone !== this.data.phone ||
      !/^\d{6}$/.test(this.data.code)
    ) {
      this.update({ error: "请先获取验证码，再填写6位短信验证码" });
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
    this.update({ loading: true, error: "" });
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
        this.update({ step: "wechat" });
      }
      this.update({ error: error.message });
    } finally {
      this.update({ loading: false });
    }
  },
}));
