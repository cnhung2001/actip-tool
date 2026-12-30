# Công cụ SHTT

Một ứng dụng chạy trên máy của bạn, gồm hai công cụ:

- **So sánh tài liệu**: đối chiếu file cần kiểm tra (ví dụ giấy chứng nhận) với file đối chiếu (ví dụ đơn đã nộp), chỉ ra từng mục khớp hay lệch.
- **Tra cứu nhãn hiệu**: lập bảng lệnh, tra trên VietnamTrademark, xuất Excel, báo cáo và bảng lệnh.

## Chạy lần đầu

Cần Node 24 trở lên và Python 3.12 hoặc 3.13.

```bash
npm install
npm run setup
npm run build
npm start
```

`npm run setup` tạo môi trường Python và file `.env`. Mở `.env`, điền `VNT_API_KEY` để dùng phần tra cứu. Phần so sánh không cần key.

Mở http://localhost:3300. Những lần sau chỉ cần `npm start`.

## Chạy bằng Docker

Cách này không cần cài Node hay Python, và tự bật lại khi máy khởi động lại.

```bash
cp .env.example .env    # rồi điền VNT_API_KEY
docker compose up -d --build
```

Dữ liệu của bản Docker nằm trong volume `data`, tách khỏi thư mục `data/` của cách chạy trực tiếp. Hai cách dùng chung cổng 3300 nên không chạy cùng lúc.

## Khi sửa code

```bash
npm run dev     # giao diện ở http://localhost:5173, tự cập nhật khi sửa
npm test        # chạy máy chủ thật với máy tra cứu giả, không trừ lượt
```

Muốn thử màn tra cứu mà không trừ lượt, mở hai cửa sổ:

```bash
npm run mock
VNT_MCP_URL=http://127.0.0.1:8787/mcp VNT_API_KEY=test-key DATA_DIR=./data-test npm run dev
```

## Cần biết

- **Lượt tra cứu**: cả bảng lệnh được gộp vào một lần gọi nên mỗi lần chạy trừ 1 lượt. Chạy lại đúng bảng cũ lấy từ máy, không trừ lượt. Hạn mức đặt trong `.env`. Ứng dụng chỉ đếm lượt do chính nó gọi, không biết lượt bạn dùng ở `vnt-mcp-ui` hay nơi khác.
- **Tài liệu khách hàng**: file gốc bị xoá ngay sau khi so sánh. Ảnh trang, kết quả và ghi chú nằm trong `data/` cho tới khi bạn xoá lần chạy ở trang Lịch sử. Không có gì được gửi ra ngoài; chỉ phần tra cứu gọi tới VietnamTrademark.
- **Chưa có đăng nhập**: ứng dụng chỉ mở cho chính máy này. Muốn máy khác trong mạng dùng được, đặt `HOST=0.0.0.0` và `ALLOWED_HOSTS=<ip máy>:3300`; khi đó ai trong mạng cũng xem được mọi kết quả.
- **Phản hồi lỗi**: nút “Báo lỗi” có ở mỗi công cụ. Đánh dấu một hay nhiều mục trong danh sách kết quả để báo lỗi đúng các mục đó. Xem lại ở trang Phản hồi. Phản hồi chỉ lưu trong `data/` trên máy này. Đặt `FEEDBACK=off` trong `.env` rồi tải lại trang để tắt; phản hồi cũ vẫn được giữ. Với Docker, chạy lại `docker compose up -d` sau khi sửa.
- **Sao lưu**: dừng ứng dụng rồi chép thư mục `data/`.

## Cấu trúc

| Thư mục | Nội dung |
| --- | --- |
| `web/` | Giao diện React, Tailwind |
| `server/` | Máy chủ Hono, lịch sử (SQLite), hàng đợi so sánh |
| `server/lookup/` | Logic tra cứu, lấy từ `vnt-mcp-ui` |
| `python/` | Logic so sánh, lấy từ `doccompare`, thêm vị trí trên trang và báo tiến độ |
| `dev/` | Cài đặt lần đầu, máy tra cứu giả |
