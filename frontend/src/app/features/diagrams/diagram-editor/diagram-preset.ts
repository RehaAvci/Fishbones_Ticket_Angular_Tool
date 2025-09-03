import { Bone } from '../diagrams';

// Simple local UID so we don't depend on crypto.randomUUID()
const uid = (() => { let i = 0; return (p='b') => `${p}_${Date.now().toString(36)}_${(i++).toString(36)}`; })();

const SIX_M = ['People', 'Machine', 'Method', 'Environment', 'Measurement', 'Materials'] as const;

/**
 * Returns a default fishbone for the classic “6M” categories.
 * Roots use parentId=null. You can add/edit default sub-bones below.
 */
export function makeSixMBones(): Bone[] {
  const bones: Bone[] = [];

  // Root categories
  const roots = SIX_M.map(label => ({ id: uid('root'), parentId: null, label, info: '' as string }));
  bones.push(...roots);

  // Optional starter children (customize freely)
  const seed = (rootLabel: typeof SIX_M[number], labels: string[]) => {
    const parent = roots.find(r => r.label === rootLabel)!;
    labels.forEach(l => bones.push({ id: uid('c'), parentId: parent.id, label: l, info: '' }));
  };

  seed('People',      ['Cause']);
  seed('Machine',     ['Cause']);
  seed('Method',    ['Cause']);
  seed('Environment',    ['Cause']);
  seed('Measurement',  ['Cause']);
  seed('Materials', ['Cause']);

  return bones;
}
