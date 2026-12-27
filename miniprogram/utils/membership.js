const { parseDate } = require("./date.js");
function membershipView(user) {
  const member = user && user.membership;
  const isVip = !!(member && member.active === true && (!member.level || member.level === "VIP"));
  const date = member && member.expires_at ? parseDate(member.expires_at) : null;
  const vipExpiry = isVip && date && !Number.isNaN(date.getTime())
    ? `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}` : "";
  return {isVip, vipExpiry, membershipLabel:isVip ? "VIP 会员" : "普通用户"};
}
module.exports = {membershipView};
