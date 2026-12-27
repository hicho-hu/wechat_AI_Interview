const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const { upload, readFile } = require("../../utils/upload.js");
Page(sharePage({
  data: {
    loading: true,
    busy: false,
    error: "",
    onboarding: false,
    user: null,
    nickname: "",
    avatarUrl: "",
    avatarPath: "",
    initial: "你",
    phone: "",
    code: "",
    oldCode: "",
    password: "",
    phoneAction: "",
    targetSeconds: 0,
    currentSeconds: 0,
    sending: "",
    phoneLabel: "未绑定",
    hasPhone: false,
    wechatBound: false,
    wechatBusy: false,
  },
  onLoad(options) {
    this.alive = true;
    this.owner = api.session()?.user.uid;
    this.setData({ onboarding: options.onboarding === "1" });
    this.proofs = {};
    this.sentAt = {};
  },
  async onShow() {
    this.visible = true;
    if (api.ensureLogin()) {
      const uid = api.session().user.uid;
      if (uid !== this.owner) {
        this.owner = uid;
        this.nicknameDirty = false;
        this.proofs = {};
        this.avatarTicket = null;
        this.avatarUploadTicket = null;
        this.avatarRequest?.abort?.();
        this.avatarRequest = null;
        this.safe({ avatarPath: "", phoneAction: "", busy: false });
      }
      await this.load();
    }
    this.tick();
  },
  onHide() {
    this.visible = false;
    clearTimeout(this.timer);
  },
  onUnload() {
    this.alive = false;
    this.visible = false;
    this.avatarRequest?.abort?.();
    this.avatarRequest = null;
    clearTimeout(this.timer);
  },
  valid() {
    return (
      this.alive && String(api.session()?.user.uid) === String(this.owner)
    );
  },
  safe(value) {
    if (this.valid()) this.setData(value);
  },
  async load() {
    const owner = this.owner;
    try {
      const user = await api.request("/users/me");
      if (!this.valid() || this.owner !== owner) return;
      api.updateUser(user);
      this.setData({
        user,
        nickname: this.nicknameDirty ? this.data.nickname : user.nickname,
        avatarUrl: api.absoluteUrl(user.avatar_url),
        initial: (user.nickname || "你").slice(0, 1),
        hasPhone: !!user.phone_verified,
        wechatBound: user.wechat_binding?.bound === true,
        phoneLabel: user.login_phone
          ? user.login_phone.slice(0, 3) + "****" + user.login_phone.slice(-4)
          : "未绑定",
        loading: false,
        error: "",
      });
    } catch (error) {
      if (this.owner === owner)
        this.safe({ loading: false, error: error.message });
    }
  },
  async bindWechat() {
    if (
      this.data.busy ||
      this.data.wechatBusy ||
      this.data.wechatBound ||
      !this.valid()
    )
      return;
    if (!this.data.hasPhone) {
      this.safe({ error: "请先绑定并验证手机号，再绑定微信" });
      return;
    }
    const owner = this.owner;
    this.safe({ wechatBusy: true, error: "" });
    try {
      await require("../../utils/permissions.js").ensurePrivacy(
        "绑定微信账号",
      );
      if (!this.valid() || this.owner !== owner) return;
      if (!this.wechatAttempt) {
        const result = await new Promise((resolve, reject) =>
          wx.login({
            success: resolve,
            fail: () => reject(new Error("未取得微信授权，请重试")),
          }),
        );
        if (!result.code) throw new Error("未取得微信授权，请重试");
        this.wechatAttempt = {
          code: result.code,
          key: "bind-wechat-" + api.nonce(),
        };
      }
      if (!this.valid() || this.owner !== owner) return;
      const user = await api.post(
        "/users/me/wechat-binding",
        { code: this.wechatAttempt.code },
        { key: this.wechatAttempt.key },
      );
      if (!this.valid() || this.owner !== owner) return;
      api.updateUser(user);
      this.wechatAttempt = null;
      this.safe({ user, wechatBound: user.wechat_binding?.bound === true });
      wx.showToast({ title: "微信绑定成功", icon: "success" });
    } catch (error) {
      if (error.code !== "NETWORK_ERROR") this.wechatAttempt = null;
      this.safe({ error: error.message });
    } finally {
      this.safe({ wechatBusy: false });
    }
  },
  input(event) {
    const field = event.currentTarget.dataset.field;
    if (!["nickname", "phone", "code", "oldCode", "password"].includes(field))
      return;
    let value = event.detail.value || "";
    if (field === "nickname") this.nicknameDirty = true;
    if (["phone", "code", "oldCode"].includes(field))
      value = value.replace(/\D/g, "").slice(0, field === "phone" ? 11 : 6);
    if (field === "phone" && value !== this.data.phone) {
      delete this.proofs.TARGET;
      this.phoneAttempt = null;
    }
    this.safe({ [field]: value, error: "" });
  },
  chooseAvatar(event) {
    if (this.data.busy || !event.detail.avatarUrl) return;
    this.avatarTicket = null;
    this.avatarUploadTicket = null;
    this.safe({ avatarPath: event.detail.avatarUrl, error: "" });
  },
  async saveProfile() {
    if (this.data.busy || !this.valid()) return;
    const owner = this.owner;
    const current = () => this.valid() && this.owner === owner;
    const nickname = this.data.nickname.trim();
    if (!nickname || nickname.length > 80) {
      this.safe({ error: "昵称需为1至80个字符" });
      return;
    }
    this.safe({ busy: true, error: "" });
    try {
      const avatarPath = this.data.avatarPath;
      if (avatarPath) {
        if (!this.avatarTicket) {
          const raw = await readFile(avatarPath),
            bytes = new Uint8Array(raw);
          if (!current()) return;
          const png =
            bytes[0] === 137 &&
            bytes[1] === 80 &&
            bytes[2] === 78 &&
            bytes[3] === 71;
          const jpeg = bytes[0] === 255 && bytes[1] === 216;
          if (!png && !jpeg) throw new Error("请选择PNG或JPEG头像");
          if (bytes.byteLength > 2 * 1024 * 1024)
            throw new Error("头像需小于2MB，请重新选择");
          const ticket = await upload(
            avatarPath,
            {
              filename: png ? "avatar.png" : "avatar.jpg",
              content_type: png ? "image/png" : "image/jpeg",
              media_type: "AVATAR",
            },
            () => {},
            {
              ticket: this.avatarUploadTicket,
              isCurrent: current,
              onTicket: (value) => {
                if (current()) this.avatarUploadTicket = value;
              },
              onRequest: (task) => {
                if (current()) this.avatarRequest = task;
                else task?.abort?.();
              },
            },
          );
          if (!current()) return;
          this.avatarTicket = ticket;
        }
        if (!current()) return;
        await api.request("/users/me/avatar", {
          method: "PATCH",
          data: { asset_id: this.avatarTicket.asset_id },
        });
      }
      if (!current()) return;
      await api.request("/users/me", { method: "PATCH", data: { nickname } });
      if (!current()) return;
      this.safe({ avatarPath: "" });
      this.nicknameDirty = false;
      this.avatarTicket = null;
      this.avatarUploadTicket = null;
      await this.load();
      if (!current()) return;
      wx.showToast({ title: "资料已保存", icon: "success" });
      if (this.data.onboarding) this.continue();
    } catch (error) {
      if (current()) this.safe({ error: error.message });
    } finally {
      if (current()) {
        this.avatarRequest = null;
        this.safe({ busy: false });
      }
    }
  },
  continue() {
    if (!this.data.busy || this.data.onboarding)
      wx.switchTab({ url: "/pages/home/index" });
  },
  phoneOpen() {
    this.proofs = {};
    this.phoneAttempt = null;
    this.safe({
      phoneAction: this.data.hasPhone ? "CHANGE_PHONE" : "BIND_PHONE",
      phone: "",
      code: "",
      oldCode: "",
      password: "",
      error: "",
    });
  },
  phoneClose() {
    if (!this.data.busy) this.safe({ phoneAction: "", error: "" });
  },
  tick() {
    clearTimeout(this.timer);
    const now = Date.now();
    this.safe({
      targetSeconds: Math.max(
        0,
        Math.ceil(((this.sentAt?.TARGET || 0) - now) / 1000),
      ),
      currentSeconds: Math.max(
        0,
        Math.ceil(((this.sentAt?.CURRENT || 0) - now) / 1000),
      ),
    });
    if (
      this.visible &&
      this.valid() &&
      (this.data.targetSeconds || this.data.currentSeconds)
    )
      this.timer = setTimeout(() => this.tick(), 1000);
  },
  async sendCode(event) {
    const role =
      event.currentTarget.dataset.role === "CURRENT" ? "CURRENT" : "TARGET";
    if (
      this.data.busy ||
      this.data.sending ||
      !this.data.phoneAction ||
      Date.now() < (this.sentAt[role] || 0)
    )
      return;
    const phone =
      role === "CURRENT" ? this.data.user.login_phone : this.data.phone;
    if (!/^1[3-9]\d{9}$/.test(phone || "")) {
      this.safe({ error: "请输入有效的11位手机号" });
      return;
    }
    const body = { phone, purpose: this.data.phoneAction, phone_role: role };
    this.sendAttempts = this.sendAttempts || {};
    const fingerprint = JSON.stringify(body);
    if (this.sendAttempts[role]?.fingerprint !== fingerprint)
      this.sendAttempts[role] = { fingerprint, key: api.nonce() };
    this.safe({ sending: role, error: "" });
    try {
      const result = await api.post("/users/me/sms-code", body, {
        key: this.sendAttempts[role].key,
      });
      if (!this.valid()) return;
      this.proofs[role] = { phone, challengeId: result.challenge_id };
      this.sentAt[role] = Date.now() + (result.resend_after || 60) * 1000;
      delete this.sendAttempts[role];
      this.tick();
      wx.showToast({ title: "验证码已发送", icon: "none" });
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ sending: "" });
    }
  },
  async savePhone() {
    if (this.data.busy || !this.data.phoneAction) return;
    const target = this.proofs.TARGET,
      current = this.proofs.CURRENT,
      changing = this.data.phoneAction === "CHANGE_PHONE";
    if (
      !target ||
      target.phone !== this.data.phone ||
      !/^\d{6}$/.test(this.data.code) ||
      (changing &&
        (!current ||
          current.phone !== this.data.user.login_phone ||
          !/^\d{6}$/.test(this.data.oldCode)))
    ) {
      this.safe({
        error: changing
          ? "请验证原手机号和新手机号的6位验证码"
          : "请获取并填写6位短信验证码",
      });
      return;
    }
    if (this.data.password && this.data.password.length < 10) {
      this.safe({ error: "登录密码至少10个字符" });
      return;
    }
    const body = {
      phone: this.data.phone,
      challenge_id: target.challengeId,
      code: this.data.code,
      ...(changing
        ? {
            current_challenge_id: current.challengeId,
            current_code: this.data.oldCode,
          }
        : this.data.password
          ? { new_password: this.data.password }
          : {}),
    };
    const fingerprint = JSON.stringify([this.data.phoneAction, body]);
    if (this.phoneAttempt?.fingerprint !== fingerprint)
      this.phoneAttempt = { fingerprint, key: api.nonce() };
    this.safe({ busy: true, error: "" });
    try {
      const result = await api.post(
        changing ? "/users/me/phone-change" : "/users/me/phone-binding",
        body,
        { key: this.phoneAttempt.key },
      );
      if (!this.valid()) return;
      api.saveSession(result);
      this.phoneAttempt = null;
      this.proofs = {};
      this.safe({
        phoneAction: "",
        phone: "",
        code: "",
        oldCode: "",
        password: "",
      });
      await this.load();
      wx.showToast({
        title: changing ? "手机号已更换" : "手机号已绑定",
        icon: "success",
      });
    } catch (error) {
      this.safe({ error: error.message });
    } finally {
      this.safe({ busy: false });
    }
  },
}));
