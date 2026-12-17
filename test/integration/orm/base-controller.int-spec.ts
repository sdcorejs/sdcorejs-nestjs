import 'reflect-metadata';
import { Controller, Injectable, Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { DataSource } from 'typeorm';
import request from 'supertest';
import { BaseController } from '../../../src/core/orm/base-controller';
import { BaseService } from '../../../src/core/orm/base-service';
import { createTestDataSource } from '../../fixtures/pg-mem-datasource';
import { TestProduct } from '../../fixtures/test-product.entity';
import { TestProductRepository } from '../../fixtures/test-product.repository';

interface TestProductDto {
  id: string;
  code?: string;
  name?: string;
  deletable?: boolean;
  restorable?: boolean;
}

@Injectable()
class TestProductService extends BaseService<TestProduct, TestProductDto> {
  mapDTO(e: TestProduct | undefined | null): TestProductDto | null {
    if (!e) return null;
    return { id: e.id, code: e.code, name: e.name, deletable: true, restorable: true };
  }
}

@Controller('test-products')
class TestProductController extends BaseController<TestProduct, TestProductDto> {
  constructor(svc: TestProductService) {
    super(svc);
  }
}

class StrictProductService extends BaseService<TestProduct, TestProductDto> {
  constructor(repo: TestProductRepository) {
    super(repo, { mutationPolicy: 'strict' });
  }
  mapDTO(row?: TestProduct | null) {
    return row ? { id: row.id, deletable: row.isActive === true } : null;
  }
}

@Controller('strict-products')
class StrictProductController extends BaseController<TestProduct, TestProductDto> {
  constructor(svc: StrictProductService) {
    super(svc, { deleteMode: 'soft' });
  }
}

describe('BaseController (HTTP integration)', () => {
  let app: INestApplication;
  let ds: DataSource;

  beforeAll(async () => {
    ds = await createTestDataSource([TestProduct]);
    await ds.getRepository(TestProduct).save([
      { code: 'C1', name: 'Foo', isActive: true },
      { code: 'C2', name: 'Bar', isActive: true },
    ]);

    @Module({
      controllers: [TestProductController, StrictProductController],
      providers: [
        { provide: TestProductRepository, useFactory: () => new TestProductRepository(ds) },
        {
          provide: StrictProductService,
          useFactory: (repo: TestProductRepository) => new StrictProductService(repo),
          inject: [TestProductRepository],
        },
        {
          provide: TestProductService,
          useFactory: (r: TestProductRepository) => new TestProductService(r),
          inject: [TestProductRepository],
        },
      ],
    })
    class TestModule {}

    const mod = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = mod.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await ds?.destroy();
  });

  it('POST /test-products/paging returns ApiResponse envelope', async () => {
    const res = await request(app.getHttpServer()).post('/test-products/paging').send({ pageNumber: 0, pageSize: 10 });
    expect(res.status).toBe(201);
    expect(res.body.data.total).toBe(2);
    expect(res.body.data.items).toHaveLength(2);
  });

  it('GET /test-products/:id returns single entity', async () => {
    const [first] = await ds.getRepository(TestProduct).find();
    const res = await request(app.getHttpServer()).get(`/test-products/${first.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.code).toBe(first.code);
  });

  it('POST /test-products/search returns ApiResponse', async () => {
    const res = await request(app.getHttpServer()).post('/test-products/search?keyword=Foo').send([]);
    expect(res.status).toBe(201);
    expect(res.body.data).toHaveLength(1);
  });

  it('does not bind a read runner supplied in HTTP body or query', async () => {
    const repo = app.get(TestProductRepository);
    const paging = jest.spyOn(repo, 'paging');
    const search = jest.spyOn(repo, 'search');
    const detail = jest.spyOn(repo, 'detail');
    try {
      const fake = { isTransactionActive: true, isReleased: false };
      const paged = await request(app.getHttpServer()).post('/test-products/paging?qr=forged').send({ pageNumber: 0, qr: fake });
      expect(paged.status).toBe(201);
      expect(paging.mock.calls[0][2]).toBeUndefined();
      const found = await request(app.getHttpServer()).post('/test-products/search?keyword=Foo&qr=forged').send([]);
      expect(found.status).toBe(201);
      expect(search.mock.calls[0][2]).toBeUndefined();
      const id = paged.body.data.items[0].id;
      const one = await request(app.getHttpServer()).get(`/test-products/${id}?qr=forged`);
      expect(one.status).toBe(200);
      expect(detail.mock.calls[0][2]).toBeUndefined();
    } finally {
      paging.mockRestore();
      search.mockRestore();
      detail.mockRestore();
    }
  });

  it('returns 403 without changing a mixed batch, soft deletes allowed rows and retains legacy hard delete', async () => {
    const products = ds.getRepository(TestProduct);
    const [ok, blocked] = await products.save([
      { code: 'X1', name: 'Allowed', isActive: true },
      { code: 'X2', name: 'Blocked', isActive: false },
    ]);
    const client = request(app.getHttpServer());
    const denied = await client.delete('/strict-products/' + ok.id + ',' + blocked.id).expect(403);
    expect(denied.body.code).toBe('core.repository.mutation-denied');
    expect(await products.countBy({ id: ok.id })).toBe(1);
    expect(await products.countBy({ id: blocked.id })).toBe(1);
    await client.delete('/strict-products/' + ok.id).expect(200, { data: null });
    expect(await products.countBy({ id: ok.id })).toBe(0);
    expect((await products.findOne({ where: { id: ok.id }, withDeleted: true }))?.deletedAt).toBeInstanceOf(Date);
    await client.delete('/test-products/' + blocked.id).expect(200, { data: null });
    expect(await products.findOne({ where: { id: blocked.id }, withDeleted: true })).toBeNull();
  });
});
