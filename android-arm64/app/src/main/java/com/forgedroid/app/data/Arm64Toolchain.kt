package com.forgedroid.app.data

data class Arm64Tool(
    val id: String,
    val name: String,
    val summary: String,
    val scriptAsset: String,
    val sizeEstimate: String,
    val launchCommand: String,
    val requiresOptIn: Boolean = false
)

object Arm64Toolchain {
    val tools = listOf(
        Arm64Tool(
            id = "ubuntu-arm64",
            name = "Ubuntu 24.04 Base (ARM64)",
            summary = "Prebuilt proot-aarch64 + official Ubuntu Base arm64 tarball.",
            scriptAsset = "scripts/00-bootstrap-ubuntu-arm64.sh",
            sizeEstimate = "~110 MB unpacked",
            launchCommand = "$HOME/.forgedroid/bin/ubuntu-shell"
        ),
        Arm64Tool(
            id = "node-arm64",
            name = "Node.js v22 LTS (ARM64)",
            summary = "Prebuilt linux-arm64 tarball; zero compilation.",
            scriptAsset = "scripts/01-install-node-arm64.sh",
            sizeEstimate = "~95 MB unpacked",
            launchCommand = "node -v && npm -v"
        ),
        Arm64Tool(
            id = "antigravity",
            name = "Antigravity CLI (agy)",
            summary = "Official installer executed inside Ubuntu ARM64 PRoot.",
            scriptAsset = "scripts/02-install-antigravity-arm64.sh",
            sizeEstimate = "~35 MB binary",
            launchCommand = "agy"
        ),
        Arm64Tool(
            id = "craft-anything",
            name = "Craft Anything",
            summary = "Prebuilt linux-aarch64 release tarball (no Rust build).",
            scriptAsset = "scripts/03-install-craft-anything-arm64.sh",
            sizeEstimate = "~22 MB tarball",
            launchCommand = "craft-anything --help"
        ),
        Arm64Tool(
            id = "rea",
            name = "REA (Reverse Engineer Anything)",
            summary = "Pure JS rea-agents via npx (--ignore-scripts).",
            scriptAsset = "scripts/04-install-rea-arm64.sh",
            sizeEstimate = "~12 MB package",
            launchCommand = "rea-agents --help"
        ),
        Arm64Tool(
            id = "camofox",
            name = "Camofox Browser",
            summary = "Node wrapper + prebuilt camoufox lin.arm64.zip + Xvfb.",
            scriptAsset = "scripts/05-install-camofox-arm64.sh",
            sizeEstimate = "~1.8 GB unpacked",
            launchCommand = "cd ~/.forgedroid/tools/camofox-browser && npm start",
            requiresOptIn = true
        )
    )
}
