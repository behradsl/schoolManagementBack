function persianSortKey(value?: string | null) {
  return (value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/\u200c/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .trim();
}

export function compareByLastName(
  a?: { firstName?: string | null; lastName?: string | null } | null,
  b?: { firstName?: string | null; lastName?: string | null } | null,
) {
  const last = persianSortKey(a?.lastName).localeCompare(persianSortKey(b?.lastName), 'fa');
  if (last) return last;
  return persianSortKey(a?.firstName).localeCompare(persianSortKey(b?.firstName), 'fa');
}
