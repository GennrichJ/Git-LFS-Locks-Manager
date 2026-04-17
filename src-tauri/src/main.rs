#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    git_lfs_lock_manager::run();
}
