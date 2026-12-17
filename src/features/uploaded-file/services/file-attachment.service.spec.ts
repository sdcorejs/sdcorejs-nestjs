import { normalizeTarget } from './file-attachment.service';

describe('File attachment target', () => {
  const target = { module: 'catalog', resourceType: 'Product', resourceId: 42, role: 'cover' };
  it('preserves opaque ids and canonicalizes integer ids', () => {
    expect(normalizeTarget({ ...target, resourceId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAA1' }).resourceId).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    );
    expect(normalizeTarget(target)).toEqual({ ...target, resourceId: '42' });
    expect(normalizeTarget({ ...target, resourceId: 'item_7' }).resourceId).toBe('item_7');
  });
  it.each([0, -1, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '', ' 42', 'a\nb', 'x'.repeat(257)])(
    'refuses malformed ID %p',
    (resourceId) => {
      expect(() => normalizeTarget({ ...target, resourceId })).toThrow();
    },
  );
  it('does not merge scope or actor information supplied on the input', () => {
    const input = { ...target, tenantCode: 'another', attachedBy: 'another' };
    expect(normalizeTarget(input)).toEqual({ ...target, resourceId: '42' });
  });
});
