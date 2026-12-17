import type { QueryRunner } from 'typeorm';

/** Use the same PostgreSQL schema as the host DataSource, including non-default schemas. */
export function featureTable(runner: QueryRunner, name: string): string {
  const { options, driver } = runner.connection;
  if (options.type !== 'postgres') throw new Error('Core system migrations require PostgreSQL');
  if (!runner.isTransactionActive) throw new Error('Run Core system migrations in a transaction');
  return [options.schema, (options.entityPrefix ?? '') + name]
    .filter((part): part is string => !!part)
    .map((part) => driver.escape(part.replaceAll('"', '""')))
    .join('.');
}
