import { type Plan, seats } from "@ep/venue-model";
export function validate(p: Plan) {
  if (!p.name.trim() || [...p.areas, ...p.bands].some((i) => !i.name.trim()))
    return "请填写图名、区域和价位区名称";
  for (const group of [p.areas, p.bands])
    if (new Set(group.map((i) => i.name.trim())).size !== group.length)
      return "区域或价位区名称重复";
  for (const a of p.areas) {
    const labels = new Set<string>();
    for (const b of a.blocks)
      for (const s of seats(b)) {
        const label = [
          a.name,
          (b.section || b.name).trim(),
          s.row ? s.row + "排" : "",
          s.num + "座",
        ].join(" ");
        if (labels.has(label))
          return "座号重复，请调整分区或起始编号 · " + label;
        labels.add(label);
      }
  }
}
