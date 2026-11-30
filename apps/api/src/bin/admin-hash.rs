//! Prints an argon2id PHC hash for ADMIN_PASSWORD_HASH. Reads the password from stdin
//! (no echo on a terminal), so it never lands in shell history or the process list.
use std::{
    io::{self, BufRead, IsTerminal, Write},
    process::{Command, ExitCode},
};

use garmin_fit_extractor_api::admin::hash_password;

fn main() -> ExitCode {
    let tty = io::stdin().is_terminal();
    if tty {
        eprint!("Admin password: ");
        let _ = io::stderr().flush();
        let _ = Command::new("stty").arg("-echo").status();
    }
    let mut password = String::new();
    let read = io::stdin().lock().read_line(&mut password);
    if tty {
        let _ = Command::new("stty").arg("echo").status();
        eprintln!();
    }
    if read.is_err() {
        eprintln!("could not read the password");
        return ExitCode::FAILURE;
    }
    let password = password.trim_end_matches(['\r', '\n']);
    if password.is_empty() {
        eprintln!("password must not be empty");
        return ExitCode::FAILURE;
    }
    match hash_password(password) {
        Ok(hash) => {
            println!("{hash}");
            ExitCode::SUCCESS
        }
        Err(_) => {
            eprintln!("hashing failed");
            ExitCode::FAILURE
        }
    }
}
