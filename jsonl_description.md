## Claude Code JSONL 格式參考文件

每個 .jsonl 檔案的每一行是一個獨立的 JSON 物件，代表一個事件。

### 檔案目錄結構
~/.claude/projects/
└── [專案路徑編碼，斜線換成連字號]/
    ├── [session-uuid].jsonl   ← 完整對話歷史
    └── [summary-uuid].jsonl   ← 對話摘要

### 每行 JSON 的完整欄位

#### 共同欄位（每種 type 都有）
{
  "parentUuid": "上一則訊息的 uuid，第一則為 null",
  "isSidechain": false,
  "userType": "external",
  "cwd": "/專案的工作目錄",
  "sessionId": "session 的 UUID",
  "version": "Claude Code 版本號",
  "uuid": "這則訊息的唯一 UUID",
  "timestamp": "2025-06-02T18:46:59.937Z"
}

#### type: "user"（使用者輸入）
{
  "type": "user",
  "message": {
    "role": "user",
    "content": "使用者輸入的文字"
  }
}

#### type: "assistant"（Claude 回應，純文字）
{
  "type": "assistant",
  "message": {
    "role": "assistant",
    "content": [
      {
        "type": "text",
        "text": "Claude 的回應文字"
      }
    ],
    "usage": {
      "input_tokens": 1234,
      "output_tokens": 567,
      "cache_creation_input_tokens": 0,
      "cache_read_input_tokens": 890
    }
  }
}

#### type: "assistant"（Claude 思考過程 thinking）
{
  "type": "assistant",
  "message": {
    "role": "assistant",
    "content": [
      {
        "type": "thinking",
        "thinking": "Claude 的內部思考文字"
      }
    ]
  }
}

#### type: "assistant"（tool_use，呼叫工具）
{
  "type": "assistant",
  "message": {
    "role": "assistant",
    "content": [
      {
        "type": "tool_use",
        "id": "tool_use_id_abc123",
        "name": "Bash",
        "input": {
          "command": "ls -la",
          "description": "列出目錄內容"
        }
      }
    ]
  }
}

#### type: "user"（tool_result，工具執行結果）
{
  "type": "user",
  "message": {
    "role": "user",
    "content": [
      {
        "type": "tool_result",
        "tool_use_id": "tool_use_id_abc123",
        "content": "指令執行的輸出結果"
      }
    ]
  }
}

#### type: "summary"（對話摘要）
{
  "type": "summary",
  "summary": "這個 session 的摘要文字",
  "leafUuid": "最後一則訊息的 uuid"
}

### 常見工具名稱（tool_use 的 name 欄位）
- Bash（執行指令）
- Read（讀取檔案）
- Write（寫入檔案）
- Edit（編輯檔案）
- Glob（搜尋檔案）
- Grep（搜尋內容）
- LS（列出目錄）
- TodoRead / TodoWrite（待辦事項）
- WebSearch（網路搜尋）

### session 狀態判斷
- active：最後一行的 timestamp 距現在不超過 30 秒
- idle：超過 30 秒沒有新的事件
