![License](https://img.shields.io/badge/License-MIT-green.svg) ![Node.js](https://img.shields.io/badge/Node.js-18%2B-blue.svg) ![Status](https://img.shields.io/badge/Status-Stable-brightgreen.svg) ![Stars](https://img.shields.io/github/stars/sunilkumar770/free-claude-code-with-nim?style=social) ![Forks](https://img.shields.io/github/forks/sunilkumar770/free-claude-code-with-nim?style=social)

# Free Claude Code with NIM

A lightweight Node.js bridge to run **Claude Code CLI** using **NVIDIA NIM** (kimi k2.6,minimax 2.7, Qwen, etc.) for free.

## Features
- Bypasses Anthropic API billing by routing requests to NVIDIA NIM.
- Handles Anthropic-specific message formats and tool use.
- Hardened against crashes and connection resets.
- Supports both streaming and non-streaming responses.

## Setup

1. **Prerequisites**
   - [Node.js](https://nodejs.org/) installed.
   - [Claude Code CLI](https://claude.ai/code) installed (`npm install -g @anthropic-ai/claude-code`).
   - An NVIDIA NIM API Key (Get it for free at [NVIDIA Build](https://build.nvidia.com/)).

2. **Configuration**
   - Create a `.env` file in the root directory:
     ```env
     NVIDIA_API_KEY=your_nvidia_api_key_here
     PORT=4001
     ```

3. **Start the Bridge**
   ```bash
   node nim_bridge.js
   ```

4. **Launch Claude Code**
   Set the environment variables to point to the local bridge and use the dummy key:
   ```powershell
   # PowerShell
   $env:CLAUDE_BASE_URL="http://127.0.0.1:4001/v1"
   $env:ANTHROPIC_BASE_URL="http://127.0.0.1:4001/v1"
   $env:ANTHROPIC_API_KEY="sk-ant-sid01-abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc123abc1231234"
   claude
   ```

## How it works
The bridge acts as a proxy that:
1. Translates Anthropic's `messages` format to OpenAI-compatible format used by NVIDIA NIM.
2. Normalizes URLs to prevent double `/v1/v1` issues.
3. Injects tool definitions as system prompts.
4. Returns the exact headers and status codes Claude Code expects.

## Security
- **No Keys in Code**: All API keys are loaded via environment variables.
- **Local Only**: By default, the bridge runs on `localhost` (127.0.0.1).

## License
MIT
