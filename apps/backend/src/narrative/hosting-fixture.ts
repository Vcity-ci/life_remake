/** Shared test data: a situation with independently motivated actors and pressure. */
export function hostingFixture(situation = "敌军占据山口，堡中守军与迁民互相需要") {
  return {
    worldRuleRefs: [],
    situation,
    actors: [{ name: "巡防统领", identity: "边堡守将", goal: "保住边民与守军", forces: "巡防队与烽燧", relationships: "依靠向导，与敌军对抗" }],
    locations: [{ name: "边堡", conditions: "扼守山口", resources: "守军与烽燧", obstacles: "雨季道路受阻", connections: "山道通向邻堡" }],
    pressures: [{ source: "敌军侦察队", condition: "守军未干预山口行动", development: "敌军摸清道路并扩大封锁" }],
    stakes: ["边民安全与实际指挥权"]
  };
}

/** Fill the added writer choice in historical transport fixtures; settlement stays independent. */
export function writerChangeFixture(payload: any, args: any, fallbackStat = "intelligence") {
  const tool = payload.tools?.find((entry: any) => (entry.function ?? entry).parameters?.properties?.attributeChange);
  if (!tool || Object.hasOwn(args, "attributeChange")) return args;
  const names: Record<string, string> = { 智力: "intelligence", 魅力: "charisma", 家境: "family", 气运: "fortune", 体魄: "physique" };
  const text = JSON.stringify(payload.input ?? payload.messages);
  const label = text.match(/本段成长属性：([^。]+)。/)?.[1];
  args.attributeChange = { stat: label ? names[label] : fallbackStat, direction: "up" };
  return args;
}

export function eventHostingFixture(roles: Array<{ id: string; kind: string; name?: string }> = []) {
  return {
    situation: "土地与资源分配不均，乡里生计受税负与战乱压力影响。",
    forces: [{ name: "地方官署", basis: "地方土地与征税权", relationships: "依靠地方大户，与流民武装争夺资源" }],
    locations: [{ name: "河谷", resources: "田地与渡口", connections: "连通乡里与县城" }],
    pressures: ["土地集中与征税负担"],
    introductions: [],
    flowBindings: roles.filter(role => !role.name).map(role => ({ roleId: role.id, name: "实名" + role.id })),
    characterInitialStates: roles.filter(role => role.kind === "character").map(role => ({ roleId: role.id,
      goal: "守护自己所依靠的人与生计", forces: "已有的同伴与本领", relationships: "已有乡里与组织关系" }))
  };
}
