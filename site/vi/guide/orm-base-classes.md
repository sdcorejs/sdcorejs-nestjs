# Các lớp cơ sở ORM {#orm-base-classes}

Stack tiêu chuẩn là `BaseController → BaseService → BaseRepository`, được tham số hóa bằng một entity
và DTO. Repository đảm nhiệm cơ chế truy vấn/phạm vi, service ánh xạ output miền và mutation
policy, còn controller cung cấp một bề mặt HTTP nhỏ.

## Entity và repository {#entity-and-repository}

```ts
import { Inject, Injectable } from '@nestjs/common';
import { Column, DataSource, Entity, Index } from 'typeorm';
import {
  AUDIT_STRATEGY,
  BaseEntity,
  BaseRepository,
  ContextService,
  Scoped,
  SearchableFields,
  TENANCY_STRATEGY,
  WithAudit,
  type IAuditStrategy,
  type ITenancyStrategy,
} from '@sdcorejs/nestjs/core';

@SearchableFields({ exact: ['sku'], contain: ['name'], activeColumn: 'isActive' })
@Entity('product')
@Index(['tenantCode', 'sku'], { unique: true })
export class Product extends WithAudit(BaseEntity) {
  @Column() @Scoped() tenantCode!: string;
  @Column() sku!: string;
  @Column() name!: string;
  @Column({ default: true }) isActive!: boolean;
}

@Injectable()
export class ProductRepository extends BaseRepository<Product> {
  constructor(
    dataSource: DataSource,
    context: ContextService,
    @Inject(TENANCY_STRATEGY) tenancy: ITenancyStrategy,
    @Inject(AUDIT_STRATEGY) audit: IAuditStrategy,
  ) {
    super(Product, dataSource, {
      contextService: context,
      tenancyStrategy: tenancy,
      auditStrategy: audit,
      logHistory: true,
    });
  }
}
```

`logHistory: true` chỉ ghi lịch sử khi đã đăng ký recorder; bật
`actionHistory: {...}` sẽ đăng ký service tương ứng theo mặc định. Thao tác ghi lịch sử có phạm vi thất bại trước commit
nếu tài nguyên đã lưu không thể cung cấp đầy đủ phạm vi.

## Service và DTO {#service-and-dto}

```ts
import { Injectable } from '@nestjs/common';
import { BaseService, type Dto } from '@sdcorejs/nestjs/core';

export interface ProductDto extends Dto {
  sku: string;
  name: string;
}

@Injectable()
export class ProductService extends BaseService<Product, ProductDto> {
  constructor(repository: ProductRepository) {
    super(repository);
  }

  mapDTO(entity: Product | undefined | null): ProductDto | null {
    if (!entity) return null;
    return {
      id: entity.id,
      sku: entity.sku,
      name: entity.name,
      deletable: true,
      restorable: Boolean(entity.deletedAt),
    };
  }
}
```

`deletable` và `restorable` là cờ policy cấp service. `delete()`, `softDelete()` và
`restore()` chỉ tác động lên DTO có cờ tương ứng là true.

## Controller và hành vi HTTP thực tế {#controller-and-actual-http-behavior}

```ts
import { Controller } from '@nestjs/common';
import { BaseController } from '@sdcorejs/nestjs/core';

@Controller('products')
export class ProductController extends BaseController<Product, ProductDto> {
  constructor(service: ProductService) {
    super(service);
  }
}
```

| Method | Route | Status mặc định của Nest | Body |
| --- | --- | --- | --- |
| POST | `/products/search?keyword=...` | 201 | `{ data: ProductDto[] }` |
| POST | `/products/paging` | 201 | `{ data: { items, total } }` |
| GET | `/products/:id` | 200 | `{ data: ProductDto \| null }` |
| DELETE | `/products/:id` | 200 | `{ data: null }` |

Không có `@HttpCode(204)` trên delete. Hãy override route và thêm `@HttpCode(...)` nếu
ứng dụng cần contract khác.

Tự thêm route có kiểm tra quyền và dữ liệu đầu vào cho `all()`, `pagingDeleted()`,
khôi phục, tạo, cập nhật và nhập dữ liệu. Trên `BaseController`, `deleteMode: 'soft'` chỉ thay đổi
route DELETE sẵn có. Ở service, `mutationPolicy: 'strict'` kiểm tra cả lô khi repository có sẵn
đang giữ khóa hàng. Xem [các bước nâng cấp](/vi/migrations/1.3-to-1.4).

## Phân trang, filter, relation và tìm kiếm {#paging-filters-relations-and-search}

- Trang được đánh số từ 0; `pageSize` bị bỏ qua/không dương trở thành 10 và giá trị trên 200 bị giới hạn.
- `all()` không có giới hạn. Không cung cấp nó dưới dạng endpoint public chung.
- `BaseRepositoryArgs.relations` hỗ trợ đường dẫn có dấu chấm và áp dụng phạm vi cho entity join có `@Scoped()`.
- `andWheres` dành cho điều kiện do ứng dụng sở hữu. Không bao giờ đặt chuỗi thô từ client vào SQL.
- Tên cột sort/filter được phân giải dựa trên metadata TypeORM.
- Tìm kiếm UUID là tra cứu có phạm vi chính xác; tìm kiếm được cấu hình trả về tối đa 20 hàng.
- Tìm kiếm chứa cần extension `unaccent` của PostgreSQL.

## Metadata schema {#schema-metadata}

```ts
import { Schema, SchemaProp } from '@sdcorejs/nestjs/core';

@Schema({ name: 'Product', description: 'Sellable catalog item' })
class ProductForm {
  @SchemaProp({ label: 'SKU', required: true, unique: true })
  sku!: string;
}
```

`@Schema()` và `@SchemaProp()` đính kèm metadata hướng đến UI được `service.schema()` trả về; chúng
không validate request. Dùng `ZodValidationGuard` để validation khi chạy.

## Transaction {#transactions}

Các method thay đổi của repository nhận một `QueryRunner` tùy chọn. Đối với thao tác có phạm vi, runner được cung cấp
phải có transaction đang hoạt động. Repository chỉ tự khởi tạo, commit, rollback và release
runner khi caller không cung cấp runner.

API đọc cũng nhận `qr?: QueryRunner` ở **tham số cuối**: repository/service có
`paging(req, args, qr)`, `pagingDeleted(req, args, qr)`, `all(filters, args, qr)`,
`search(keyword, filters, qr)`, `detail(id, args, qr)`; repository còn có
`findByIds(ids, args, qr)`. Lời gọi không truyền runner giữ nguyên hành vi.

```ts
const result = await dataSource.transaction(async (manager) => {
  // Retain application authorization and scope setup around this operation.
  return productService.paging(request, { relations: ['category'] }, manager.queryRunner);
});
```

Runner phải thuộc đúng DataSource của repository, manager phải gắn với runner đó,
chưa release và có transaction đang hoạt động. Runner không hợp lệ bị từ chối trước khi đọc
bằng mã `core.repository.invalid-query-runner`, kể cả truy vấn danh sách ID rỗng.
Chỉ `undefined` nghĩa là không truyền runner; `null` không hợp lệ. Core dùng kết nối hiện có,
không tự bắt đầu, commit, rollback hay release transaction được truyền vào, kể cả khi lỗi.
Caller chịu trách nhiệm kết thúc transaction và xử lý lỗi. Cách này tránh xin kết nối thứ hai
khi các transaction đã giữ hết pool, đồng thời đọc được dữ liệu chưa commit của transaction đó.

Phạm vi tenant và relation, bộ lọc, sắp xếp, phân trang và ánh xạ DTO vẫn được giữ.
Nhánh tìm bằng UUID hiện có áp dụng phạm vi tenant nhưng bỏ qua bộ lọc caller; nếu cần
thêm điều kiện nghiệp vụ, dùng `paging` với bộ lọc `id` chính xác cùng các điều kiện đó.
QueryRunner chỉ là API phía server; `BaseController` không nhận runner từ dữ liệu HTTP.

Dùng `runInTransaction` để kết hợp nhiều thao tác ghi của service. Truyền runner ở tham số cuối của
`create`, `import`, `update`, `delete`, `softDelete` và `restore`. Với `updateVersioned`, truyền
runner trong đối tượng tùy chọn. Để lỗi truyền tới nơi sở hữu transaction nhằm rollback cả dữ liệu lẫn lịch sử.
