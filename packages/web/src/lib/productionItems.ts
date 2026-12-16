import type { ProductRun } from './popData';

export const programKey = (value?: string | null) =>
  (value ?? '').trim().toUpperCase().replace(/^O?0*(?=\d)/, '');

export type ItemRow = {
  key: string;
  name: string;
  code?: string;
  programs: Set<string>;
  machines: Set<string>;
  quantity: number;
};

export function itemKey(product: Pick<ProductRun, 'productCode' | 'machineId' | 'programNo' | 'productionName'>) {
  const code = product.productCode?.trim();
  return code ? JSON.stringify(['product', code]) : JSON.stringify(['unassigned', product.machineId,
    programKey(product.programNo), product.productionName]);
}

export function groupProductionItems(products: ProductRun[]): ItemRow[] {
  const rows = new Map<string, ItemRow>();
  const ensure = (product: Pick<ProductRun, 'productCode' | 'machineId' | 'programNo' | 'productionName'>) => {
    const key = itemKey(product);
    let row = rows.get(key);
    if (!row) {
      const code = product.productCode?.trim() || undefined;
      const savedName = product.productionName.trim();
      const named = savedName && programKey(savedName) !== programKey(product.programNo);
      row = { key, name: code ? savedName || code : named ? savedName : '품목 미지정', code,
        programs: new Set(), machines: new Set(), quantity: 0 };
      rows.set(key, row);
    }
    if (product.programNo) row.programs.add(product.programNo);
    if (product.machineId) row.machines.add(product.machineId);
    return row;
  };

  for (const product of products) {
    const row = ensure(product);
    row.quantity += product.partsCount;
  }

  return [...rows.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'ko'));
}
