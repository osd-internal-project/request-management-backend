-- "chat ของฉัน": chat ของ LibreChat ที่ผู้ใช้เพิ่มเองในแผงผู้ช่วย AI (30 ธ.ค. 2569)
-- เพิ่มตารางใหม่อย่างเดียว ไม่แตะตารางหรือแถวเดิม
-- CreateTable
CREATE TABLE "user_chat_widgets" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_chat_widgets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_chat_widgets_companyId_idx" ON "user_chat_widgets"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "user_chat_widgets_userId_companyId_publicId_key" ON "user_chat_widgets"("userId", "companyId", "publicId");

-- AddForeignKey
ALTER TABLE "user_chat_widgets" ADD CONSTRAINT "user_chat_widgets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_chat_widgets" ADD CONSTRAINT "user_chat_widgets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
