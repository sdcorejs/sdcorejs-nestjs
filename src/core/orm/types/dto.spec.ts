import path from 'node:path';
import ts from 'typescript';
import type { ActionFlags, Dto } from './dto.types';

describe('Dto contract generation', () => {
  it('exposes source declarations for the built-in optional actions', () => {
    const file = path.join(__dirname, 'dto.types.ts');
    const program = ts.createProgram([file], { types: [], target: ts.ScriptTarget.ES2022 });
    const source = program.getSourceFile(file)!;
    const dto = source.statements.find(
      (node): node is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(node) && node.name.text === 'Dto',
    )!;
    const type = program.getTypeChecker().getTypeAtLocation(dto);
    for (const key of ['canRead', 'canUpdate', 'canDelete', 'canRestore']) {
      const property = type.getProperty(key)!;
      expect(property.valueDeclaration?.kind).toBe(ts.SyntaxKind.PropertySignature);
      expect(property.flags & ts.SymbolFlags.Optional).toBeTruthy();
    }
  });

  it('keeps numeric IDs and custom action verbs independent of standard flags', () => {
    const item: Dto<number> & ActionFlags<'approve' | 'retryPayment'> = { id: 9, canUpdate: false, canRetryPayment: true };
    expect(item.canApprove).toBeUndefined();
    expect(item.canUpdate).toBe(false);
    expect(item.canRetryPayment).toBe(true);
  });
});
