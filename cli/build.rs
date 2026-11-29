fn main() -> std::io::Result<()> {
    println!("cargo:rerun-if-changed=assets/workspace.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        winresource::WindowsResource::new()
            .set_icon("assets/workspace.ico")
            .set("ProductName", "Personal Workspace")
            .set("FileDescription", "Personal Workspace CLI")
            .set(
                "OriginalFilename",
                concat!("PersonalWorkspace-Ver.", env!("CARGO_PKG_VERSION"), ".exe"),
            )
            .compile()?;
    }
    Ok(())
}
