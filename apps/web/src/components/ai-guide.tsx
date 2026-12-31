import { CopyBlock } from "./copy-block";
import "../guides.css";

export const AI_GUIDE_ID = "ai-guide";

const config = (server: object) => JSON.stringify({ mcpServers: { "runners-garage": server } }, null, 2);
const SNIPPET = (url: string) => config({ type: "http", url });
const OMP_SNIPPET = (url: string, clientId: string) => config({ type: "http", url, oauth: { clientId } });
const ASK_AGENT = (url: string, clientId: string) =>
  `เพิ่ม MCP server ชื่อ runners-garage แบบ HTTP ที่ URL ${url} ให้หน่อย ถ้าคุณไม่มี OAuth client ID ของตัวเอง ให้ตั้งเป็น ${clientId}`;
const STARTER_PROMPTS = [
  "ดูการวิ่ง 4 สัปดาห์ล่าสุดของฉัน แล้ววางแผนซ้อมสัปดาห์หน้าให้หน่อย",
  "ตั้งโซนหัวใจของฉันจาก LTHR ล่าสุดให้หน่อย",
];

/** Settings section: how to connect an AI assistant to the MCP server at this app's own origin. */
export function AiGuide() {
  const { origin } = window.location;
  const url = `${origin}/mcp`;
  const clientId = `${origin}/oauth/agent-client.json`;
  return <section className="card ai-guide" id={AI_GUIDE_ID} aria-labelledby="ai-guide-title" data-testid="ai-guide">
    <h2 id="ai-guide-title">เชื่อมกับ AI</h2>
    <p className="muted">ให้ผู้ช่วย AI อ่านการวิ่ง ช่วยวางแผนซ้อม และจัดการงานวิ่งให้ คุณเลือกเองว่าจะอนุญาตอะไร</p>

    <div className="ai-guide-part">
      <h3>Claude (เว็บ มือถือ และเดสก์ท็อป)</h3>
      <ol>
        <li>เปิด claude.ai ไปที่ Settings → Connectors → Add custom connector</li>
        <li>ตั้งชื่ออะไรก็ได้ เช่น Runner's Garage แล้ววาง URL ด้านล่างในช่อง URL</li>
        <li>กดเชื่อมต่อ แล้วเข้าสู่ระบบด้วย Google ที่หน้า Runner's Garage</li>
        <li>หน้าอนุมัติจะขอสิทธิ์ให้เลือก กดอนุญาตเพื่อเสร็จสิ้น</li>
      </ol>
      <CopyBlock label="URL ของ server" text={url} />
      <p>เพิ่มครั้งเดียวบน claude.ai แล้วใช้ได้ทั้งในแอป Claude บนมือถือและเดสก์ท็อป Custom connector ใช้ได้ทุกแพ็กเกจ (แพ็กเกจ Free เพิ่มได้ 1 ตัว)</p>
      <p>สิทธิ์ที่หน้าอนุมัติขอ:</p>
      <ul>
        <li>อ่านกิจกรรมวิ่ง ค่า threshold และตารางซ้อม (จำเป็น)</li>
        <li>สร้างและแก้ไขตารางซ้อม (ไม่บังคับ)</li>
        <li>สั่งซิงก์กิจกรรมจาก Garmin (ไม่บังคับ)</li>
        <li>เพิ่มและแก้ไขงานวิ่ง บันทึกการแข่ง ตู้เหรียญ และไฟล์ (ไม่บังคับ ถ้าเชื่อมไว้ก่อนแล้วต้องเชื่อมใหม่)</li>
      </ul>
      <p>ไม่อยากให้สิทธิ์ข้อไหนที่ไม่บังคับ ก็เอาเครื่องหมายถูกออกก่อนกดอนุญาตได้</p>
    </div>

    <div className="ai-guide-part">
      <h3>แอปหรือ coding agent อื่นที่รองรับ MCP</h3>
      <p>ใช้ URL เดียวกับด้านบน ถ้าแอปให้ตั้งค่าเป็นไฟล์ ใช้รูปแบบ HTTP MCP ทั่วไปนี้</p>
      <CopyBlock label="ตัวอย่างค่า config" text={SNIPPET(url)} />
      <p>หรือให้ agent ตั้งค่าให้เอง โดยคัดลอกประโยคนี้ไปบอก</p>
      <CopyBlock label="ประโยคให้ agent ตั้งค่าแทน" text={ASK_AGENT(url, clientId)} />
    </div>

    <div className="ai-guide-part">
      <h3>ถ้าล็อกอินจาก agent ไม่ผ่าน</h3>
      <p>ถ้าหน้าล็อกอินขึ้น <code>invalid_request</code> หรือ agent ถามหา OAuth client ID ให้ใช้ค่านี้</p>
      <CopyBlock label="OAuth client ID" text={clientId} />
      <p>สำหรับ omp ใส่ค่านี้ใน <code>~/.omp/agent/mcp.json</code> แล้วรัน <code>/mcp reload</code> และ <code>/mcp reauth runners-garage</code></p>
      <CopyBlock label="ตัวอย่างค่า config ของ omp" text={OMP_SNIPPET(url, clientId)} />
      <p>หน้าอนุมัติจะบอกว่าเราตรวจสอบไม่ได้ว่าเป็นโปรแกรมใด ซึ่งเป็นเรื่องปกติของวิธีนี้ กดอนุญาตเฉพาะเมื่อคุณเพิ่งสั่งล็อกอินเอง</p>
    </div>

    <div className="ai-guide-part">
      <h3>ตัวอย่างคำสั่งเริ่มต้น</h3>
      {STARTER_PROMPTS.map((prompt, index) => <CopyBlock key={prompt} label={`คำสั่งตัวอย่าง ${index + 1}`} text={prompt} />)}
    </div>

    <div className="ai-guide-part">
      <h3>ChatGPT</h3>
      <p data-testid="ai-guide-chatgpt">ChatGPT ยังไม่รองรับ เพราะการเขียนข้อมูลผ่าน MCP ต้องใช้ ChatGPT แพ็กเกจธุรกิจ และแอปนี้ยังไม่รับการ sign-in ของ ChatGPT</p>
    </div>
  </section>;
}
