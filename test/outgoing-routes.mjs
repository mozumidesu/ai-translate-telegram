/*
 * A delayed vault refresh must not put a translation from a new route under
 * the old outgoing cache key. The real outgoing code and core use a fake Net.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { built, check, done } from "./lib.mjs";
import { fakeManager } from "./fakes.mjs";
const store=fakeManager();
const {useHost,useNet,settlingKeys,settings,fresh,translateOutgoing}=await built(
    'export { useHost } from "./ai-translate/core/host";\n'
    +'export { useNet } from "./ai-translate/core/net";\n'
    +'export { settlingKeys } from "./ai-translate/core/vault";\n'
    +'export { settings, fresh } from "./src/storage";\n'
    +'export { translateOutgoing } from "./src/outgoing";'
);
useHost({config:settings,set:()=>{},recent:()=>[],meId:()=>undefined,notice:()=>{},appName:()=>"Telegram",dialect:()=>"telegram"});
const asked=[];
useNet(async ({url})=>{
    asked.push(url);
    const text=url.startsWith("https://first.invalid/")?"First endpoint":"Second endpoint";
    return {status:200,data:JSON.stringify({choices:[{message:{content:"[ru] "+text},finish_reason:"stop"}]}),header:()=>null};
});
const select=url=>{store["ai-translate-settings"].providerSlots=JSON.stringify([{id:"vault-timing",provider:"openai",keys:{openai:"fake-key"},models:{openai:"same-model"},baseUrls:{openai:url}}]);};
const chat="-1001234567890", message="обсудим это немного позднее";
select("https://first.invalid/v1");
let release;
settlingKeys(new Promise(resolve=>{release=resolve;}));
const pending=translateOutgoing(chat,message,[]);
select("https://second.invalid/v1");
fresh();
release();
const answer=await pending;
check("translation begun while refresh pending uses current address", answer?.text, "second endpoint");
select("https://first.invalid/v1");
const back=await translateOutgoing(chat,message,[]);
check("old address does not reuse result from new address", back?.text, "first endpoint");
check("both endpoints were actually requested", asked.map(url=>new URL(url).hostname), ["second.invalid","first.invalid"]);
const repeat=await translateOutgoing(chat,message,[]);
check("same route still deduplicates", [repeat?.text,asked.length], ["first endpoint",2]);
done();
