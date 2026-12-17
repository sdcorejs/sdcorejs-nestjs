import type { MessageCatalog } from './types';

/**
 * Built-in English messages for every `core.*` code `@sdcorejs/nestjs` throws. Consumers merge
 * their own catalog over this via `I18nModule.forRoot({ catalogs })`. Templates use `{var}`
 * placeholders matching the `data` thrown with each `apiError`.
 */
export const CORE_CATALOG_EN: MessageCatalog = {
  // validation
  'core.validation.failed': 'Validation failed',
  'core.validation.uuid': 'Invalid UUID',
  'core.validation.uuid-v4': 'Invalid UUID v4',
  'core.validation.page-number.min': 'Page number must be 0 or greater',
  'core.validation.page-size.min': 'Page size must be at least 1',
  'core.validation.page-size.max': 'Page size must not exceed 200',
  // cache
  'core.cache.invalid-redis-key-prefix': 'Redis cache key prefix is invalid',
  // trusted request identity
  'core.context.identity-conflict': 'Verified principal conflicts with trusted gateway identity',
  'core.context.verified-principal-invalid': 'Verified principal could not be mapped to request identity',
  'core.context.verified-principal-missing': 'Verified principal is required',
  // permission
  'core.permission.forbidden': 'You do not have permission to perform this action',
  'core.permission.internal-secret-missing': 'Missing internal secret header',
  'core.permission.internal-secret-mismatch': 'Invalid internal secret',
  'core.permission.internal-secret-provider-missing': 'Internal secret provider is not configured',
  // repository
  'core.repository.invalid-filter': 'Invalid filter',
  'core.repository.invalid-id': 'Invalid identifier',
  'core.repository.invalid-version': 'Invalid expected version',
  'core.repository.version-conflict': 'Version precondition failed',
  'core.repository.invalid-patch': 'Cannot patch a managed column',
  'core.repository.mutation-denied': 'Mutation not permitted',
  'core.repository.no-change': 'No record was changed',
  'core.repository.invalid-query-runner': 'A read QueryRunner must belong to this DataSource and have an active transaction',
  'core.repository.invalid-uuid': 'Invalid UUID: {id}',
  'core.repository.invalid-field-name': 'Invalid field name: {field}',
  'core.repository.invalid-sort-field': 'Invalid sort field: {field}',
  'core.repository.column-not-found': 'Column not found: {field}',
  'core.repository.relation-not-found': 'Relation not found: {relation}',
  'core.repository.relation-not-found-in': 'Relation {relation} not found in {parent}',
  'core.repository.column-not-found-in': 'Column {column} not found in {parent}',
  'core.repository.not-found': 'Resource not found',
  // uploaded files
  'core.file.cleanup-failed': 'File cleanup failed',
  'core.file.delete-failed': 'File deletion failed',
  'core.file.empty': 'No file provided',
  'core.file.expired': 'Temporary file has expired',
  'core.file.invalid-checksum': 'Invalid upload checksum',
  'core.file.invalid-disposition': 'Invalid file disposition',
  'core.file.invalid-meta': 'Invalid uploaded file metadata',
  'core.file.invalid-temporary-options': 'Temporary file options cannot override visibility or lifetime',
  'core.file.invalid-upload': 'Uploaded file failed validation',
  'core.file.invalid-visibility': 'Invalid file visibility',
  'core.file.not-found': 'File not found',
  'core.file.public-upload-disabled': 'Public file uploads are disabled',
  'core.file.remote-disabled': 'Remote file cloning is disabled',
  'core.file.remote-fetch-failed': 'Remote file fetch failed',
  'core.file.temporary-cleanup-required': 'Temporary uploads require configured cleanup',
  'core.file.too-large': 'Uploaded file is too large',
  'core.file.upload-completing': 'File upload completion is already in progress',
  'core.file.upload-expired': 'File upload has expired',
  'core.file.upload-failed': 'File upload failed',
  'core.file.upload-not-pending': 'File upload is not pending',
  'core.file.upload-promotion-failed': 'Uploaded object could not be finalized',
  'core.file.upload-verification-failed': 'Uploaded object could not be verified',
  // attachment publication
  'core.file.publication.binding-retired': 'The file assignment is no longer current; public rendition cleanup is pending',
  'core.file.publication.deadline': 'File publication processing timed out; the outcome requires reconciliation',
  'core.file.publication.generation-conflict': 'The file assignment generation conflicts with an existing publication intent',
  'core.file.publication.invalid-descriptor': 'Invalid file publication descriptor',
  'core.file.publication.invalid-limit': 'Invalid file publication size limit',
  'core.file.publication.namespace-denied': 'File publication is not allowed in this environment or module',
  'core.file.publication.not-configured': 'File publication is not configured correctly',
  'core.file.publication.object-conflict': 'The public rendition conflicts with the expected file descriptor',
  'core.file.publication.outcome-unknown': 'The file publication outcome is unknown and requires reconciliation',
  'core.file.publication.policy-denied': 'File publication is not allowed by the assignment policy',
  'core.file.publication.retired': 'The public rendition is absent or removed; cached copies may remain',
  'core.file.publication.retirement-unknown': 'Public rendition removal is not confirmed and requires reconciliation',
  'core.file.publication.source-integrity': 'The private source does not match its recorded version, size or checksum',
  // action history
  'core.history.not-found': 'History not found',
};

/** Built-in Vietnamese messages for every `core.*` code. */
export const CORE_CATALOG_VI: MessageCatalog = {
  // validation
  'core.validation.uuid-v4': 'UUID v4 không hợp lệ',
  'core.validation.failed': 'Dữ liệu không hợp lệ',
  'core.validation.uuid': 'UUID không hợp lệ',
  'core.validation.page-number.min': 'Số trang phải lớn hơn hoặc bằng 0',
  'core.validation.page-size.min': 'Kích thước trang tối thiểu là 1',
  'core.validation.page-size.max': 'Kích thước trang tối đa là 200',
  // cache
  'core.cache.invalid-redis-key-prefix': 'Tiền tố khóa Redis cache không hợp lệ',
  // trusted request identity
  'core.context.identity-conflict': 'Danh tính đã xác thực xung đột với danh tính từ gateway tin cậy',
  'core.context.verified-principal-invalid': 'Không thể ánh xạ principal đã xác thực thành danh tính request',
  'core.context.verified-principal-missing': 'Yêu cầu principal đã xác thực',
  // permission
  'core.permission.forbidden': 'Bạn không có quyền thực hiện hành động này',
  'core.permission.internal-secret-missing': 'Thiếu header internal secret',
  'core.permission.internal-secret-mismatch': 'Internal secret không hợp lệ',
  'core.permission.internal-secret-provider-missing': 'Chưa cấu hình internal secret provider',
  // repository
  'core.repository.invalid-filter': 'Bộ lọc không hợp lệ',
  'core.repository.invalid-id': 'Mã định danh không hợp lệ',
  'core.repository.invalid-version': 'Phiên bản yêu cầu không hợp lệ',
  'core.repository.version-conflict': 'Dữ liệu không còn khớp phiên bản yêu cầu',
  'core.repository.invalid-patch': 'Không thể sửa cột do hệ thống quản lý',
  'core.repository.mutation-denied': 'Không được phép thay đổi dữ liệu',
  'core.repository.no-change': 'Không có bản ghi nào thay đổi',
  'core.repository.invalid-query-runner': 'QueryRunner đọc phải thuộc đúng DataSource và có transaction đang hoạt động',
  'core.repository.invalid-uuid': 'UUID không hợp lệ: {id}',
  'core.repository.invalid-field-name': 'Tên trường không hợp lệ: {field}',
  'core.repository.invalid-sort-field': 'Trường sắp xếp không hợp lệ: {field}',
  'core.repository.column-not-found': 'Không tìm thấy cột: {field}',
  'core.repository.relation-not-found': 'Không tìm thấy quan hệ: {relation}',
  'core.repository.relation-not-found-in': 'Không tìm thấy quan hệ {relation} trong {parent}',
  'core.repository.column-not-found-in': 'Không tìm thấy cột {column} trong {parent}',
  'core.repository.not-found': 'Không tìm thấy tài nguyên',
  // uploaded files
  'core.file.cleanup-failed': 'Dọn dẹp tệp thất bại',
  'core.file.delete-failed': 'Xóa tệp thất bại',
  'core.file.empty': 'Chưa cung cấp tệp',
  'core.file.expired': 'Tệp tạm đã hết hạn',
  'core.file.invalid-checksum': 'Checksum tải lên không hợp lệ',
  'core.file.invalid-disposition': 'Cách hiển thị tệp không hợp lệ',
  'core.file.invalid-meta': 'Metadata tệp tải lên không hợp lệ',
  'core.file.invalid-temporary-options': 'Tùy chọn tệp tạm không được thay đổi quyền truy cập hoặc thời hạn',
  'core.file.invalid-upload': 'Tệp tải lên không vượt qua kiểm tra',
  'core.file.invalid-visibility': 'Quyền truy cập tệp không hợp lệ',
  'core.file.not-found': 'Không tìm thấy tệp',
  'core.file.public-upload-disabled': 'Chức năng tải tệp public đang tắt',
  'core.file.remote-disabled': 'Chức năng sao chép tệp từ xa đang tắt',
  'core.file.remote-fetch-failed': 'Không thể tải tệp từ xa',
  'core.file.temporary-cleanup-required': 'Tệp tạm yêu cầu cấu hình dọn dẹp',
  'core.file.too-large': 'Tệp tải lên quá lớn',
  'core.file.upload-completing': 'Tệp đang được hoàn tất tải lên',
  'core.file.upload-expired': 'Phiên tải tệp lên đã hết hạn',
  'core.file.upload-failed': 'Tải tệp lên thất bại',
  'core.file.upload-not-pending': 'Tệp không ở trạng thái chờ tải lên',
  'core.file.upload-promotion-failed': 'Không thể hoàn tất object đã tải lên',
  'core.file.upload-verification-failed': 'Không thể xác minh object đã tải lên',
  // attachment publication
  'core.file.publication.binding-retired': 'Liên kết tệp không còn hiệu lực; bản sao công khai đang chờ dọn dẹp',
  'core.file.publication.deadline': 'Quá thời gian xử lý công khai tệp; kết quả cần được đối soát',
  'core.file.publication.generation-conflict': 'Phiên bản liên kết tệp xung đột với yêu cầu công khai đã lưu',
  'core.file.publication.invalid-descriptor': 'Thông tin mô tả công khai tệp không hợp lệ',
  'core.file.publication.invalid-limit': 'Giới hạn kích thước tệp công khai không hợp lệ',
  'core.file.publication.namespace-denied': 'Không cho phép công khai tệp trong môi trường hoặc phân hệ này',
  'core.file.publication.not-configured': 'Chưa cấu hình đúng chức năng công khai tệp',
  'core.file.publication.object-conflict': 'Bản sao công khai xung đột với thông tin mô tả tệp dự kiến',
  'core.file.publication.outcome-unknown': 'Chưa xác định được kết quả công khai tệp; cần đối soát',
  'core.file.publication.policy-denied': 'Chính sách liên kết tệp không cho phép công khai tệp',
  'core.file.publication.retired': 'Bản sao công khai không tồn tại hoặc đã được xóa; bản trong bộ nhớ đệm có thể vẫn còn',
  'core.file.publication.retirement-unknown': 'Chưa xác nhận việc xóa bản sao công khai; cần đối soát',
  'core.file.publication.source-integrity': 'Tệp nguồn riêng tư không khớp phiên bản, kích thước hoặc mã kiểm tra đã lưu',
  // action history
  'core.history.not-found': 'Không tìm thấy lịch sử',
};

/** Built-in catalogs keyed by language code. */
export const CORE_CATALOGS = { en: CORE_CATALOG_EN, vi: CORE_CATALOG_VI };
