const {test}=require("node:test");
const assert=require("node:assert/strict");
const {harness}=require("./helpers.cjs");

test("VIP identity follows active membership and expires safely without invented dates",()=>{
  const {membershipView}=harness().load("utils/membership");
  assert.equal(membershipView({membership:{level:"VIP",active:true,expires_at:"2027-03-25T12:00:00Z"}}).isVip,true);
  assert.equal(membershipView({membership:{level:"VIP",active:false}}).isVip,false);
  assert.equal(membershipView({membership:{level:"FREE",active:true}}).isVip,false);
  assert.equal(membershipView(null).isVip,false);
  assert.equal(membershipView({membership:{level:"VIP",active:true,expires_at:"bad-date"}}).vipExpiry,"");
});

test("home and profile share the same VIP identity and clear it after expiry or logout",async()=>{
  let user={uid:"10000000",nickname:"测试用户",remaining_interviews:3,avatar_url:"https://synthetic.invalid/avatar.png",membership:{level:"VIP",active:true,expires_at:"2027-03-25T12:00:00Z"}};
  const h=harness({request:o=>o.success({statusCode:200,data:{code:"OK",data:o.url.includes("/interviews?")?{items:[],total:0}:user}})});h.login();
  const page=name=>{const d=h.load("pages/"+name+"/index.js");return{...d,data:structuredClone(d.data),setData(v){Object.assign(this.data,v);}};};
  const home=page("home"),profile=page("profile");
  await home.load();await profile.load();
  assert.equal(home.data.isVip,true);assert.equal(profile.data.isVip,true);
  assert.equal(home.data.avatarUrl,profile.data.avatarUrl);assert.equal(home.data.vipExpiry,profile.data.vipExpiry);
  user={...user,membership:{level:"VIP",active:false,expires_at:null}};
  await home.load();await profile.load();assert.equal(home.data.isVip,false);assert.equal(profile.data.isVip,false);
  h.load("utils/api").clearSession();await home.load();await profile.load();
  assert.equal(home.data.avatarUrl,"");assert.equal(profile.data.isVip,false);
});
