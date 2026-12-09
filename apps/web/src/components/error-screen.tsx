import { Link } from "@tanstack/react-router";
import { Landscape } from "./landscape";
import { LargeTitle } from "./large-title";
import { NavBar } from "./nav-bar";
import "../auth.css";

/** A page that failed to load: the paper landscape, a large title, the reason and one way out. */
export function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="auth-shell">
      <NavBar title="เกิดข้อผิดพลาด" />
      <Landscape />
      <div className="auth-body" role="alert">
        <LargeTitle title="เกิดข้อผิดพลาด" subtitle={message} trailing={null} />
        <div className="auth-actions">
          <Link className="button" to="/">กลับหน้าหลัก</Link>
        </div>
      </div>
    </div>
  );
}
