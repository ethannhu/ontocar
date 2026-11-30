import { ATLAS, CORE, LABEL } from './catalog';

export type OntologyIndex = {
  parents: Map<string, string[]>;
};

const PAIRED = /<rdf:Description\b([^>]*?)>([\s\S]*?)<\/rdf:Description>/g;
const SELF = /<rdf:Description\b([^>]*?)\/>/g;
const ABOUT = /rdf:about="([^"]+)"/;
const PARENT = /<rdfs:subClassOf\b[^>]*rdf:resource="([^"]+)"[^>]*\/?>/g;

export function parseOntology(xml: string): OntologyIndex {
  const parents = new Map<string, string[]>();
  const take = (attrs: string, body = '') => {
    const about = ABOUT.exec(attrs);
    if (!about) return;
    const supers: string[] = [];
    PARENT.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PARENT.exec(body))) supers.push(match[1]);
    parents.set(about[1], supers);
  };
  let match: RegExpExecArray | null;
  PAIRED.lastIndex = 0;
  while ((match = PAIRED.exec(xml))) take(match[1], match[2]);
  SELF.lastIndex = 0;
  while ((match = SELF.exec(xml))) {
    if (!parents.has(ABOUT.exec(match[1])?.[1] ?? '')) take(match[1]);
  }
  return { parents };
}

const subclass = (index: OntologyIndex, child: string, parent: string) => {
  const parents = index.parents.get(child);
  if (!parents) return `${child} 不在本体里`;
  if (!parents.includes(parent)) return `${child} 不是 ${parent} 的子类`;
  return '';
};

export function assertNavigationOntology(xml: string): OntologyIndex {
  const index = parseOntology(xml);
  const problems = [
    ...[
      `${CORE}Observation`,
      `${CORE}TraversabilityAssessment`,
      `${CORE}Blocked`,
      `${CORE}Caution`,
      `${CORE}Pass`,
      `${CORE}Unknown`,
      `${CORE}hasDecision`,
      `${CORE}waterDepthM`,
      `${CORE}maxWaterDepthM`,
      `${LABEL}water`,
      `${LABEL}snow`,
      `${LABEL}obstacle`,
      `${ATLAS}weather`,
      `${ATLAS}time_of_day`,
      `${ATLAS}H2O`,
    ].filter((iri) => !index.parents.has(iri)).map((iri) => `缺少 ${iri}`),
    subclass(index, `${ATLAS}rain`, `${ATLAS}weather`),
    subclass(index, `${ATLAS}fog_haze`, `${ATLAS}weather`),
    subclass(index, `${ATLAS}snow_ice`, `${ATLAS}weather`),
    subclass(index, `${ATLAS}snow`, `${ATLAS}H2O`),
    subclass(index, `${ATLAS}night`, `${ATLAS}time_of_day`),
  ].filter(Boolean);
  if (problems.length) throw new Error(`本体对不上当前规则：${problems.join('；')}`);
  return index;
}
