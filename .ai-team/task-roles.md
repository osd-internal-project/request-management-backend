# Role ที่รับ task ได้

ไฟล์นี้สร้างโดย `scripts/sync-roles.sh` ของทีมจากไฟล์ role ที่มี `assignable: true` ห้ามแก้ด้วยมือ
Team Lead ใช้รายการนี้เลือก role ของแต่ละ Issue โดยดูจากคำอธิบายว่างานตรงกับ role ไหน

- `backend-developer`: พัฒนา API, Business Logic, Database และ Integration ใช้เมื่อ Team Lead มอบหมาย task ฝั่ง backend พร้อมเลข Issue, Acceptance Criteria และชื่อ branch
- `devops-engineer`: จัดการ Docker, CI/CD pipeline, build script และ configuration ของ environment ใช้เมื่อ Team Lead มอบหมาย task ด้าน infrastructure หรือ pipeline พร้อมเลข Issue, Acceptance Criteria และชื่อ branch
- `frontend-developer`: พัฒนา UI, Frontend Component และเชื่อม API ใช้เมื่อ Team Lead มอบหมาย task ฝั่ง frontend พร้อมเลข Issue, Acceptance Criteria และชื่อ branch
