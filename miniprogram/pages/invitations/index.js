const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const sharing = require("../../utils/sharing.js");
const { copyText } = require("../../utils/clipboard.js");
const names = {
  UNIVERSAL: "通用面试",
  TEXT: "文字面试",
  VOICE: "语音面试",
  VIDEO: "视频面试",
};
function rewards(values) {
  return (
    Object.entries(values || {})
      .filter(([, n]) => Number(n) > 0)
      .map(([mode, n]) => (names[mode] || "面试") + " " + n + " 次")
      .join(" + ") || "暂无额外奖励"
  );
}
Page(
  sharePage(
    {
      data: {
        loading: true,
        busy: false,
        error: "",
        invitation: null,
        snapshot: null,
        enabled: false,
        hasInviteeReward: false,
        inviterReward: "",
        inviteeReward: "",
        rewardRows: [],
        recentRows: [],
        copyFallback: "",
        copyHint: "",
        welcomeOffer: sharing.WELCOME_OFFER,
      },
      onLoad() {
        this._alive = true;
        this.owner = api.session()?.user.uid;
        this.sequence = 0;
      },
      onUnload() {
        this._alive = false;
        this.sequence++;
      },
      async onShow() {
        if (!api.session()) {
          this.setData({
            invitation: null,
            snapshot: null,
            rewardRows: [],
            recentRows: [],
          });
          this.owner = null;
        }
        if (api.ensureLogin()) await this.load();
      },
      async onPullDownRefresh() {
        try {
          await this.load();
        } finally {
          wx.stopPullDownRefresh();
        }
      },
      valid(owner, sequence) {
        return (
          this._alive &&
          this.owner === owner &&
          api.session()?.user.uid === owner &&
          this.sequence === sequence
        );
      },
      async load() {
        const owner = api.session()?.user.uid;
        if (!owner) return;
        if (this.owner !== owner)
          this.setData({
            invitation: null,
            snapshot: null,
            rewardRows: [],
            recentRows: [],
          });
        this.owner = owner;
        const sequence = ++this.sequence;
        this.setData({ loading: true, error: "", snapshot: null });
        try {
          const invitation = await api.request("/invitations/me");
          if (!this.valid(owner, sequence)) return;
          this.setData({
            invitation,
            enabled: invitation.rules.enabled === true,
            hasInviteeReward: Object.values(
              invitation.rules.invitee_rewards || {},
            ).some((n) => Number(n) > 0),
            inviterReward: rewards(invitation.rules.inviter_rewards),
            inviteeReward: rewards(invitation.rules.invitee_rewards),
            rewardRows: (invitation.reward_records || []).map((row) => ({
              ...row,
              label:
                row.usage_type === "INVITER_REWARD"
                  ? "邀请好友奖励"
                  : "受邀注册奖励",
              amount: rewards(row.credit_allocations),
              date: ui.dateText(row.created_at),
            })),
            recentRows: (invitation.recent || []).map((row) => ({
              ...row,
              nickname: row.nickname || "新用户",
              date: ui.dateText(row.registered_at),
              avatarUrl: api.absoluteUrl(row.avatar_url),
              initial: (row.nickname || "新").slice(0, 1),
            })),
          });
          const prepared = await sharing.prepareInvitation({
            summary: invitation,
          });
          if (this.valid(owner, sequence))
            this.setData({ snapshot: prepared?.snapshot || null });
        } catch (error) {
          if (this.valid(owner, sequence))
            this.setData({ error: error.message });
        } finally {
          if (this.valid(owner, sequence)) this.setData({ loading: false });
        }
      },
      onShareAppMessage() {
        return this.owner === api.session()?.user.uid
          ? sharing.card(this.data.snapshot)
          : sharing.invitationCard();
      },
      async copy() {
        const data = this.data.invitation;
        if (!data || this.owner !== api.session()?.user.uid || !this._alive)
          return;
        const text = [
          sharing.title(undefined, "INVITE"),
          sharing.description({ scene: "INVITE" }),
          "文字、语音、视频，选你习惯的方式开始。",
          this.data.enabled &&
          Object.values(data.rules.inviter_rewards || {}).some(
            (n) => Number(n) > 0,
          )
            ? "每成功邀请 " +
              data.rules.threshold +
              " 位新朋友，邀请人可获 " +
              this.data.inviterReward +
              "。"
            : "",
          this.data.enabled && this.data.hasInviteeReward
            ? "受邀好友完成手机号验证并注册，除3次注册通用权益外，额外享 " +
              this.data.inviteeReward +
              "。"
            : "",
          "我的邀请码：" + data.code,
          "点这里领取注册权益，开始第一场练习：",
          data.url,
          "天天AI面试 · 邀请奖励按好友注册时的活动规则发放。",
        ]
          .filter(Boolean)
          .join("\n");
        try {
          await copyText(text);
          wx.showToast({ title: "邀请文案已复制", icon: "success" });
        } catch (_) {
          if (this._alive)
            this.setData({
              copyFallback: text,
              copyHint: "可长按下方文案复制",
            });
        }
      },
      poster() {
        sharing.create("INVITE");
      },
    },
    { preload: false },
  ),
);
