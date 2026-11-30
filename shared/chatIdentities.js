const tokenPattern = /https?:\/\/[^\s]+|steam:\/\/[^\s]+|@[^\s@]+/giu;
const suffix = /(?:[.,!?;:…'"”’»\)\]}]|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\uFE0F\u200D])+$/u;

export function mentionName(token) {
  return token.slice(1).replace(suffix, "");
}

export function bindChatMentions(text, members, peers, previous = {}) {
  const roster = new Map([...members, ...peers].map((member) => [member.clientId, member]));
  const bindings = new Map();
  for (const [token] of text.matchAll(tokenPattern)) {
    if (!token.startsWith("@")) continue;
    const name = mentionName(token).toLocaleLowerCase("tr");
    if (!name || name === "all" || name === "herkes") continue;
    const known = Object.hasOwn(previous, name) ? previous[name] : undefined;
    if (known) {
      bindings.set(name, known);
      continue;
    }
    const matches = [...roster.values()].filter((member) => member.nickname.toLocaleLowerCase("tr") === name);
    if (matches.length === 1) bindings.set(name, matches[0].clientId);
  }
  return Object.fromEntries(bindings);
}
