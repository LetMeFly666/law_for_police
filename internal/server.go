package internal

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"embed"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"sort"
	"strconv"
	"strings"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

//go:embed web/*
var webFiles embed.FS

type Server struct {
	DB  *sql.DB
	Cfg Config
	Mux *http.ServeMux
}

type identity struct{ UserID, DeviceID string }
type ctxKey string

// Bump this version for each user-visible release and append a matching entry
// to appUpdateReleases. Existing accounts start at 0.0.0; new accounts start
// at this version and therefore do not receive a first-use update popup.
const currentAppVersion = "1.2.6"
const currentClientDataEpoch = "2026-12-07"

type appUpdateRelease struct {
	Version    string   `json:"version"`
	Date       string   `json:"date"`
	Title      string   `json:"title"`
	Highlights []string `json:"highlights"`
	Items      []string `json:"items"`
}

// Keep every release here. The previous 1.0.0 release remains available in
// history; users last seen on 1.0.0 should receive both the beta and stable
// releases below in a single update dialog.
var appUpdateReleases = []appUpdateRelease{
	{
		Version:    "1.0.0",
		Date:       "2026-11-20",
		Title:      "学习体验与更新提示",
		Highlights: []string{"学习体验", "版本提示"},
		Items: []string{
			"增加选择题选项随机排列的初步版本。",
			"增加按账号记录版本更新内容的弹窗和历史更新入口。",
		},
	},
	{
		Version:    "1.0.1-beta",
		Date:       "2026-11-20",
		Title:      "更新内容弹窗测试版",
		Highlights: []string{"更新弹窗", "多版本测试"},
		Items: []string{
			"发布 Beta 版本，用于验证多个版本的更新说明能否按版本顺序一次性展示。",
			"更新内容增加重点词强调，历史更新列表不再重复展示本次弹窗已经显示的版本。",
		},
	},
	{
		Version:    "1.0.2",
		Date:       "2026-11-20",
		Title:      "选择题选项乱序正式版",
		Highlights: []string{"选项内容乱序", "答案解析同步"},
		Items: []string{
			"单选题、多选题会随机调换选项内容，并重新按 A/B/C/D 编号，避免只记住固定答案字母。",
			"标准答案会按新编号自动换算，解析中引用的选项字母也会同步换算，确保选项、答案和解析一致。",
		},
	},
	{
		Version:    "1.0.3",
		Date:       "2026-11-21",
		Title:      "随机练习与移动端学习体验",
		Highlights: []string{"连续随机做题", "单题答题历史", "设备分页管理"},
		Items: []string{
			"新增按题型连续随机做题，当前题型完成后自动进入下一题型；当前浏览器标签页内可以回溯。",
			"答案区域显示答题红绿记录，点击可查看正确率、折线图和每次作答时间。",
			"PWA 支持下拉刷新，减少双击放大误触；题库搜索结果高亮匹配内容。",
			"选择题每次重新加载时会尽量避开上一轮选项顺序；题友心得点赞改为局部更新。",
			"管理员后台增加设备记录独立分页；多设备恢复支持连接码和邮箱方式切换。",
		},
	},
	{
		Version:    "1.0.4",
		Date:       "2026-11-21",
		Title:      "参考答案修订与找回方式优化",
		Highlights: []string{"简答与论述参考答案", "邮箱找回"},
		Items: []string{
			"按提供的内容修订简答题 4、5 和论述题 1—4 的参考答案，并保留原意与分点结构。",
			"邮箱找回作为独立恢复方式显示，移除“可选”字样。",
		},
	},
	{
		Version:    "1.0.5",
		Date:       "2026-11-22",
		Title:      "简答题职权结构图",
		Highlights: []string{"简答题第一题", "公安机关刑事诉讼职权"},
		Items: []string{
			"在简答题第一题的答案解析中加入公安机关刑事诉讼基本职权 SVG 结构图。",
		},
	},
	{
		Version:    "1.0.6",
		Date:       "2026-11-23",
		Title:      "简答题第一题 SVG 显示优化",
		Highlights: []string{"简答题第一题 SVG", "透明背景", "宽度自适应"},
		Items: []string{
			"职权结构图最外层背景改为透明，图中各职权分区的颜色保持不变。",
			"SVG 最大宽度限制为 640px，在较窄屏幕上仍会自适应缩放。",
			"管理员界面简要优化：令牌持久保存，用户和设备列表支持排序、分页，并补充设备类型信息。",
		},
	},
	{
		Version:    "1.0.7",
		Date:       "2026-11-23",
		Title:      "管理员列表排序与分页修复",
		Highlights: []string{"管理员列表", "表头排序", "分页控件"},
		Items: []string{
			"修复管理员用户列表排序查询，避免因数据库字段别名不匹配导致列表加载失败。",
			"用户和设备列表改为点击表头箭头切换升降序，每页数量选择移至上一页和下一页之间。",
		},
	},
	{
		Version:    "1.0.8",
		Date:       "2026-11-23",
		Title:      "心得笔记与完整更新历史",
		Highlights: []string{"心得与笔记双栏切换", "学习者心得交流", "版本更新历史"},
		Items: []string{
			"将原“我的心得”入口调整为“心得笔记”，在同一窗口内通过横向滑动切换公开心得和个人笔记；没有本人心得但有笔记时，默认打开笔记页。",
			"心得列表优先展示本人发布的内容，再加载其他学习者的心得；两组内容均按点赞数量、发布时间排序。",
			"页面底部增加版本号入口，可查看从早期版本至当前版本的完整更新历史，不受登录更新提示已读状态影响。",
		},
	},
	{
		Version:    "1.0.9",
		Date:       "2026-11-23",
		Title:      "心得笔记状态记忆与选择题快捷键",
		Highlights: []string{"记住手动选择的页签", "A/B/C/D 快捷键", "回车提交答案"},
		Items: []string{
			"同一页面未刷新期间，重新打开“心得笔记”会保留上次手动选择的心得或笔记页签；首次打开仍按内容情况自动选择默认页签。",
			"做题模式下，单选题和多选题支持使用 A、B、C、D 选择或取消选项，按回车提交答案并核对；编辑输入内容、笔记或打开其他弹窗时快捷键不会触发。",
		},
	},
	{
		Version:    "1.2.0",
		Date:       "2026-12-07",
		Title:      "新考试题库与本地数据重置",
		Highlights: []string{"更新为114道新题", "本地数据重置", "旧客户端隔离"},
		Items: []string{
			"题库更新为单选30题、判断30题、多选20题、填空20题、简答10题、论述4题，共114题。",
			"按新考试题目和参考答案重新整理答案、解析、助记和法律依据；对可公开核验的内容补充权威参考来源链接。",
			"简答题和论述题补齐参考答案；对暂未找到公开原文的《公安发展“十五五”规划》相关内容明确标注待核对。",
			"判断题第25题按本次考试参考答案判为正确。",
			"首次升级时清理本项目旧题库缓存、学习记录和登录凭据，旧浏览器按新用户重新初始化。",
			"服务端拒绝旧版本客户端提交学习数据，避免旧缓存覆盖新账号。",
			"首次打开显示法律考试旧数据恢复公告。",
		},
	},
	{
		Version:    "1.2.1",
		Date:       "2026-12-07",
		Title:      "邮箱验证码和第25题答案修正",
		Highlights: []string{"邮箱验证码", "判断题第25题"},
		Items: []string{
			"邮箱找回和绑定邮箱发送验证码后，增加 60 秒重发倒计时。",
			"判断题第25题按本次考试参考答案修正为“对”（√）。",
		},
	},
	{
		Version:    "1.2.2",
		Date:       "2026-12-07",
		Title:      "第25题答案修正与答题体验调整",
		Highlights: []string{"判断题第25题答案修正", "单选和判断题即时判题", "弹窗关闭修复"},
		Items: []string{
			"判断题第25题按本次考试参考答案判为正确（√）。",
			"单选题和判断题选中选项后立即判题；多选题仍需选择完毕后手动提交。",
			"修复题库公告和版本更新提示可能重叠的问题，弹窗按顺序显示；关闭后恢复正常页面操作。",
			"恢复“发送绑定验证码”和“保存设置”的原有样式，只突出显示输入验证码后的提交按钮。",
			"调整个人笔记输入框字号，避免 iPhone PWA 聚焦输入时自动放大页面。",
			"掌握进度条移到学习时长上方，与已掌握题数放在一起。",
		},
	},
	{
		Version:    "1.2.3",
		Date:       "2026-12-10",
		Title:      "填空题支持输入核对",
		Highlights: []string{"填空题输入核对", "保留手动自评"},
		Items: []string{
			"做题模式下，填空题可以输入答案并自动核对。",
			"核对时忽略中英文标点和空白，答案内容及顺序仍须一致；多空题按题目顺序作答。",
			"不输入答案时，可以跳过输入、查看参考答案，再手动选择是否答对。",
		},
	},
	{
		Version:    "1.2.4",
		Date:       "2026-12-11",
		Title:      "填空题操作顺序与第14题修正",
		Highlights: []string{"感谢沉稳小鹿56反馈第14题问题", "跳过输入作为主要操作"},
		Items: []string{
			"感谢用户“沉稳小鹿56”反馈填空题第14题题干直接出现答案的问题。",
			"调整填空题操作顺序：将“跳过输入，查看答案”设为主要按钮；输入框和“提交答案”作为次要操作，仍可按需输入并自动核对。",
		},
	},
	{
		Version:    "1.2.5",
		Date:       "2026-12-11",
		Title:      "填空题第14题与输入区域调整",
		Highlights: []string{"第14题改为单空", "输入操作进一步弱化"},
		Items: []string{
			"填空题第14题改为只填写“脱离群众”一个空，题干不再要求填写“密切联系群众”。",
			"调整填空题输入区域：输入框与次要的“提交”按钮放在同一行并弱化显示；“跳过输入，查看答案”仍是单独、醒目的主要操作。",
		},
	},
	{
		Version:    currentAppVersion,
		Date:       "2026-12-16",
		Title:      "简答与论述答案按原始内容修订",
		Highlights: []string{"简答题第5—9题去除引导语", "论述题第1—4题恢复原始答案", "分点内容逐行显示"},
		Items: []string{
			"简答题第5—9题删除答案前多余的提示性文字，保留答案正文。",
			"论述题第1—4题按照提供的原始答案修订，不再自行概括、扩写或补充内容。",
			"简答题和论述题中的编号条目调整为逐行显示，便于阅读和记忆。",
		},
	},
}

const identityKey ctxKey = "identity"

type apiError struct {
	Detail string `json:"detail"`
}

func NewServer(db *sql.DB, cfg Config) *Server {
	s := &Server{DB: db, Cfg: cfg, Mux: http.NewServeMux()}
	s.routes()
	return s
}

func (s *Server) Handler() http.Handler {
	return securityHeaders(s.Mux)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if r.URL.Path == "/" || r.URL.Path == "/admin" || r.URL.Path == "/admin/" || strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		} else if r.URL.Path == "/app.js" || r.URL.Path == "/service-worker.js" {
			w.Header().Set("Cache-Control", "no-cache")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) routes() {
	s.Mux.HandleFunc("GET /api/health", s.health)
	s.Mux.HandleFunc("POST /api/anonymous", s.createAnonymous)
	s.Mux.Handle("POST /api/sync/exchange", s.requireAuth(requireCurrentClientDataEpoch(http.HandlerFunc(s.syncExchange))))
	s.Mux.Handle("POST /api/app-updates/claim", s.requireAuth(http.HandlerFunc(s.claimAppUpdates)))
	s.Mux.Handle("GET /api/app-updates/history", s.requireAuth(http.HandlerFunc(s.appUpdatesHistory)))
	s.Mux.Handle("POST /api/sync/join", s.requireAuth(http.HandlerFunc(s.joinByRecoveryCode)))
	s.Mux.Handle("POST /api/recovery/rotate", s.requireAuth(http.HandlerFunc(s.rotateRecoveryCode)))
	s.Mux.Handle("GET /api/me", s.requireAuth(http.HandlerFunc(s.me)))
	s.Mux.Handle("POST /api/email/request", s.requireAuth(http.HandlerFunc(s.requestBindEmail)))
	s.Mux.Handle("POST /api/email/verify", s.requireAuth(http.HandlerFunc(s.verifyBindEmail)))
	s.Mux.Handle("POST /api/recovery/email/request", http.HandlerFunc(s.requestEmailRecovery))
	s.Mux.Handle("POST /api/recovery/email/verify", s.requireAuth(http.HandlerFunc(s.verifyEmailRecovery)))
	s.Mux.Handle("GET /api/experiences", s.optionalAuth(http.HandlerFunc(s.listExperiences)))
	s.Mux.Handle("GET /api/experiences/mine", s.requireAuth(http.HandlerFunc(s.myExperiences)))
	s.Mux.Handle("GET /api/experiences/community", s.requireAuth(http.HandlerFunc(s.communityExperiences)))
	s.Mux.Handle("POST /api/experiences", s.requireAuth(http.HandlerFunc(s.createExperience)))
	s.Mux.Handle("PATCH /api/experiences/", s.requireAuth(http.HandlerFunc(s.updateExperience)))
	s.Mux.Handle("DELETE /api/experiences/", s.requireAuth(http.HandlerFunc(s.deleteExperience)))
	s.Mux.Handle("POST /api/experiences/", s.requireAuth(http.HandlerFunc(s.toggleExperienceLike)))
	s.Mux.Handle("GET /api/experiences/", s.optionalAuth(http.HandlerFunc(s.experienceLikes)))
	s.Mux.Handle("GET /api/study-time", s.requireAuth(http.HandlerFunc(s.getStudyTime)))
	s.Mux.Handle("POST /api/study-time", s.requireAuth(requireCurrentClientDataEpoch(http.HandlerFunc(s.addStudyTime))))
	s.Mux.Handle("POST /api/feedback", s.optionalAuth(http.HandlerFunc(s.createFeedback)))
	s.Mux.Handle("GET /api/feedback/mine", s.requireAuth(http.HandlerFunc(s.myFeedback)))
	s.Mux.HandleFunc("GET /api/admin/overview", s.admin(s.adminOverview))
	s.Mux.HandleFunc("GET /api/admin/users", s.admin(s.adminUsers))
	s.Mux.HandleFunc("GET /api/admin/devices", s.admin(s.adminDevices))
	s.Mux.HandleFunc("GET /api/admin/feedback", s.admin(s.listFeedback))
	s.Mux.HandleFunc("PATCH /api/admin/feedback/", s.admin(s.updateFeedback))
	s.Mux.HandleFunc("PATCH /api/admin/users/", s.admin(s.updateAdminUser))
	s.Mux.HandleFunc("POST /api/admin/users/", s.admin(s.adminResetRecoveryCode))
	s.Mux.HandleFunc("/", s.staticFiles)
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := contextWithTimeout(r, 2*time.Second)
	defer cancel()
	if err := s.DB.PingContext(ctx); err != nil {
		writeError(w, http.StatusServiceUnavailable, "database unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "service": "law-study-go"})
}

func (s *Server) createAnonymous(w http.ResponseWriter, r *http.Request) {
	if !method(w, r, http.MethodPost) {
		return
	}
	userID, err := randomUUID()
	if err != nil {
		internalError(w, err)
		return
	}
	deviceID, err := randomUUID()
	if err != nil {
		internalError(w, err)
		return
	}
	token, err := randomToken(32)
	if err != nil {
		internalError(w, err)
		return
	}
	recovery, err := randomRecoveryCode()
	if err != nil {
		internalError(w, err)
		return
	}
	nickname := randomNicknameServer()
	now := time.Now().UnixMilli()
	tx, err := s.DB.BeginTx(r.Context(), nil)
	if err != nil {
		internalError(w, err)
		return
	}
	defer tx.Rollback()
	encryptedRecovery, encErr := encryptRecoveryCode(s.Cfg.AppSecret, recovery)
	if encErr != nil {
		internalError(w, encErr)
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO users(id,recovery_hash,recovery_code_ciphertext,nickname,created_at,last_seen_app_version) VALUES(?,?,?,?,?,?)`, userID, hash(recovery), encryptedRecovery, nickname, now, currentAppVersion); err != nil {
		internalError(w, err)
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO devices(id,user_id,token_hash,created_at,last_seen,user_agent) VALUES(?,?,?,?,?,?)`, deviceID, userID, hash(token), now, now, requestUserAgent(r)); err != nil {
		internalError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"token": token, "recovery_code": recovery, "user_id": userID, "nickname": nickname, "created": true})
}

func compareAppVersions(a, b string) int {
	type version struct {
		core   [3]int
		pre    []string
		hasPre bool
	}
	parse := func(raw string) version {
		v := version{}
		raw = strings.TrimSpace(strings.TrimPrefix(raw, "v"))
		raw = strings.SplitN(raw, "+", 2)[0] // build metadata does not affect precedence
		parts := strings.SplitN(raw, "-", 2)
		for i, part := range strings.Split(parts[0], ".") {
			if i >= len(v.core) {
				break
			}
			v.core[i], _ = strconv.Atoi(part)
		}
		if len(parts) == 2 && parts[1] != "" {
			v.hasPre = true
			v.pre = strings.Split(parts[1], ".")
		}
		return v
	}
	x, y := parse(a), parse(b)
	for i := range x.core {
		if x.core[i] < y.core[i] {
			return -1
		}
		if x.core[i] > y.core[i] {
			return 1
		}
	}
	// A stable release has higher precedence than its prerelease.
	if x.hasPre != y.hasPre {
		if x.hasPre {
			return -1
		}
		return 1
	}
	if !x.hasPre {
		return 0
	}
	for i := 0; i < len(x.pre) || i < len(y.pre); i++ {
		if i >= len(x.pre) {
			return -1
		}
		if i >= len(y.pre) {
			return 1
		}
		xn, xe := strconv.Atoi(x.pre[i])
		yn, ye := strconv.Atoi(y.pre[i])
		switch {
		case xe == nil && ye == nil:
			if xn < yn {
				return -1
			}
			if xn > yn {
				return 1
			}
		case xe == nil && ye != nil:
			return -1 // numeric identifiers have lower precedence
		case xe != nil && ye == nil:
			return 1
		default:
			if x.pre[i] < y.pre[i] {
				return -1
			}
			if x.pre[i] > y.pre[i] {
				return 1
			}
		}
	}
	return 0
}

func appUpdatesAfter(version string) []appUpdateRelease {
	out := make([]appUpdateRelease, 0, len(appUpdateReleases))
	for _, release := range appUpdateReleases {
		if compareAppVersions(release.Version, version) > 0 {
			out = append(out, release)
		}
	}
	return out
}

func appUpdateClaim(previous string, enabled bool) (show, markRead bool, updates []appUpdateRelease) {
	if !enabled {
		return false, false, []appUpdateRelease{}
	}
	updates = appUpdatesAfter(previous)
	return len(updates) > 0, true, updates
}

// claimAppUpdates atomically advances the account-wide last-seen version.
// The row lock makes simultaneous requests from two devices a single claim.
func (s *Server) claimAppUpdates(w http.ResponseWriter, r *http.Request) {
	if !method(w, r, http.MethodPost) {
		return
	}
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if !decodeJSON(w, r, &req, 4<<10) {
		return
	}
	id := getIdentity(r)
	tx, err := s.DB.BeginTx(r.Context(), nil)
	if err != nil {
		internalError(w, err)
		return
	}
	defer tx.Rollback()
	var previous string
	if err = tx.QueryRowContext(r.Context(), `SELECT last_seen_app_version FROM users WHERE id=? FOR UPDATE`, id.UserID).Scan(&previous); err != nil {
		internalError(w, err)
		return
	}
	show, markRead, pending := appUpdateClaim(previous, req.Enabled)
	// Disabling the popup suppresses it without marking releases as read.
	// Re-enabling it later will still show every release since the last view.
	if markRead {
		if _, err = tx.ExecContext(r.Context(), `UPDATE users SET last_seen_app_version=? WHERE id=?`, currentAppVersion, id.UserID); err != nil {
			internalError(w, err)
			return
		}
	}
	if err = tx.Commit(); err != nil {
		internalError(w, err)
		return
	}
	if !show {
		pending = []appUpdateRelease{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"show": show, "previous_version": previous,
		"current_version": currentAppVersion, "updates": pending,
	})
}

func (s *Server) appUpdatesHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		method(w, r, http.MethodGet)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"current_version": currentAppVersion, "releases": appUpdateReleases})
}

func requireCurrentClientDataEpoch(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Law-Study-Data-Epoch") != currentClientDataEpoch {
			writeJSON(w, http.StatusUpgradeRequired, map[string]any{
				"detail":              "客户端版本过旧，请刷新页面或重新打开应用后再同步。",
				"required_data_epoch": currentClientDataEpoch,
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, err := s.authenticate(r)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "设备身份无效，请使用永久连接码恢复账号")
			return
		}
		next.ServeHTTP(w, contextWithIdentity(r, id))
	})
}

func (s *Server) optionalAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, err := s.authenticate(r); err == nil {
			r = contextWithIdentity(r, id)
		}
		next.ServeHTTP(w, r)
	})
}

func requestUserAgent(r *http.Request) string {
	userAgent := strings.ToValidUTF8(strings.TrimSpace(r.UserAgent()), "")
	if len(userAgent) > 512 {
		userAgent = strings.ToValidUTF8(userAgent[:512], "")
	}
	return userAgent
}

func (s *Server) authenticate(r *http.Request) (identity, error) {
	header := strings.TrimSpace(r.Header.Get("Authorization"))
	if !strings.HasPrefix(header, "Bearer ") {
		return identity{}, errors.New("missing token")
	}
	token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
	if len(token) < 32 || len(token) > 200 {
		return identity{}, errors.New("invalid token")
	}
	var id identity
	err := s.DB.QueryRowContext(r.Context(), `SELECT user_id,id FROM devices WHERE token_hash=?`, hash(token)).Scan(&id.UserID, &id.DeviceID)
	if err != nil {
		return identity{}, err
	}
	now := time.Now().UnixMilli()
	userAgent := requestUserAgent(r)
	_, _ = s.DB.ExecContext(r.Context(), `UPDATE devices SET last_seen=?,user_agent=? WHERE id=? AND (last_seen<? OR user_agent<>?)`, now, userAgent, id.DeviceID, now-5*60*1000, userAgent)
	return id, nil
}

func (s *Server) joinByRecoveryCode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	code := normalizeRecoveryCode(req.Code)
	if len(code) < 30 || len(code) > 40 {
		writeError(w, http.StatusBadRequest, "永久设备连接码格式不正确")
		return
	}
	var userID string
	err := s.DB.QueryRowContext(r.Context(), `SELECT id FROM users WHERE recovery_hash=?`, hash(code)).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusUnauthorized, "连接码无效或已被轮换")
		return
	}
	if err != nil {
		internalError(w, err)
		return
	}
	id := getIdentity(r)
	if _, err = s.DB.ExecContext(r.Context(), `UPDATE devices SET user_id=?,last_seen=? WHERE id=?`, userID, time.Now().UnixMilli(), id.DeviceID); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "user_id": userID})
}

func (s *Server) rotateRecoveryCode(w http.ResponseWriter, r *http.Request) {
	code, err := randomRecoveryCode()
	if err != nil {
		internalError(w, err)
		return
	}
	encrypted, err := encryptRecoveryCode(s.Cfg.AppSecret, code)
	if err != nil {
		internalError(w, err)
		return
	}
	id := getIdentity(r)
	if _, err = s.DB.ExecContext(r.Context(), `UPDATE users SET recovery_hash=?,recovery_code_ciphertext=? WHERE id=?`, hash(code), encrypted, id.UserID); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"recovery_code": code})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id := getIdentity(r)
	var nickname, email string
	var encrypted sql.NullString
	var verified bool
	var devices int
	err := s.DB.QueryRowContext(r.Context(), `SELECT nickname,COALESCE(email,''),email_verified,recovery_code_ciphertext FROM users WHERE id=?`, id.UserID).Scan(&nickname, &email, &verified, &encrypted)
	if err != nil {
		internalError(w, err)
		return
	}
	_ = s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM devices WHERE user_id=?`, id.UserID).Scan(&devices)
	recoveryCode := ""
	if encrypted.Valid && encrypted.String != "" {
		recoveryCode, err = decryptRecoveryCode(s.Cfg.AppSecret, encrypted.String)
		if err != nil {
			log.Printf("decrypt recovery code failed user=%s: %v", id.UserID, err)
			internalError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"user_id": id.UserID, "nickname": nickname, "email": email, "email_verified": verified, "device_count": devices, "recovery_code": recoveryCode})
}

type syncChange struct {
	Key       string          `json:"key"`
	Value     json.RawMessage `json:"value"`
	UpdatedAt int64           `json:"updated_at"`
}

func (s *Server) syncExchange(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Cursor  int64        `json:"cursor"`
		Changes []syncChange `json:"changes"`
	}
	if !decodeJSON(w, r, &req, 2<<20) {
		return
	}
	if len(req.Changes) > 500 || req.Cursor < 0 {
		writeError(w, http.StatusBadRequest, "单次同步记录数量或游标无效")
		return
	}
	id := getIdentity(r)
	tx, err := s.DB.BeginTx(r.Context(), nil)
	if err != nil {
		internalError(w, err)
		return
	}
	defer tx.Rollback()
	conflicts := make([]map[string]any, 0)
	var revision int64
	if err := tx.QueryRowContext(r.Context(), `SELECT sync_version FROM users WHERE id=? FOR UPDATE`, id.UserID).Scan(&revision); err != nil {
		internalError(w, err)
		return
	}
	baseRevision := revision
	for _, change := range req.Changes {
		if !validItemKey(change.Key) || len(change.Value) == 0 || len(change.Value) > 1<<20 || change.UpdatedAt < 1 {
			writeError(w, http.StatusBadRequest, "同步数据格式无效")
			return
		}
		var parsed any
		if err := json.Unmarshal(change.Value, &parsed); err != nil {
			writeError(w, http.StatusBadRequest, "同步数据不是有效 JSON")
			return
		}
		var oldJSON string
		var oldUpdated int64
		err := tx.QueryRowContext(r.Context(), `SELECT value_json,updated_at FROM user_items WHERE user_id=? AND item_key=? FOR UPDATE`, id.UserID, change.Key).Scan(&oldJSON, &oldUpdated)
		if errors.Is(err, sql.ErrNoRows) || err == nil && change.UpdatedAt >= oldUpdated {
			// Serialize per-account writes and assign a monotonically increasing
			// revision. This lets dormant devices fetch only the latest version
			// of each item without retaining every historical drawing snapshot.
			revision++
			if _, err = tx.ExecContext(r.Context(), `INSERT INTO user_items(user_id,item_key,value_json,updated_at,sync_version) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE value_json=VALUES(value_json),updated_at=VALUES(updated_at),sync_version=VALUES(sync_version)`, id.UserID, change.Key, string(change.Value), change.UpdatedAt, revision); err != nil {
				internalError(w, err)
				return
			}
			if change.Key == "profile" {
				var profile struct {
					Nickname string `json:"nickname"`
				}
				if json.Unmarshal(change.Value, &profile) == nil && strings.TrimSpace(profile.Nickname) != "" {
					if _, err = tx.ExecContext(r.Context(), `UPDATE users SET nickname=? WHERE id=?`, cleanText(profile.Nickname, 60), id.UserID); err != nil {
						internalError(w, err)
						return
					}
				}
			}
		} else if err == nil {
			var oldValue any
			if json.Unmarshal([]byte(oldJSON), &oldValue) == nil {
				conflicts = append(conflicts, map[string]any{"key": change.Key, "value": oldValue, "updated_at": oldUpdated})
			}
		} else {
			internalError(w, err)
			return
		}
	}
	if revision != baseRevision {
		if _, err = tx.ExecContext(r.Context(), `UPDATE users SET sync_version=? WHERE id=?`, revision, id.UserID); err != nil {
			internalError(w, err)
			return
		}
	}
	if err = tx.Commit(); err != nil {
		internalError(w, err)
		return
	}
	// Read from a consistent snapshot. A cursor of zero naturally downloads
	// the current account snapshot; an old device only receives item revisions
	// newer than its last cursor. Deletions are represented as tombstones.
	readTx, err := s.DB.BeginTx(r.Context(), &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		internalError(w, err)
		return
	}
	defer readTx.Rollback()
	var snapshotVersion int64
	if err := readTx.QueryRowContext(r.Context(), `SELECT sync_version FROM users WHERE id=?`, id.UserID).Scan(&snapshotVersion); err != nil {
		internalError(w, err)
		return
	}
	cursor := req.Cursor
	if cursor > snapshotVersion {
		cursor = 0 // handles a restored database or stale browser cursor
	}
	rows, err := readTx.QueryContext(r.Context(), `SELECT item_key,value_json,updated_at,sync_version FROM user_items WHERE user_id=? AND sync_version>? AND sync_version<=? ORDER BY sync_version LIMIT 501`, id.UserID, cursor, snapshotVersion)
	if err != nil {
		internalError(w, err)
		return
	}
	changes := make([]map[string]any, 0, 500)
	hasMore := false
	lastVersion := cursor
	for rows.Next() {
		var version, updated int64
		var key, raw string
		if err := rows.Scan(&key, &raw, &updated, &version); err != nil {
			rows.Close()
			internalError(w, err)
			return
		}
		if len(changes) == 500 {
			hasMore = true
			break
		}
		var value any
		if json.Unmarshal([]byte(raw), &value) != nil {
			rows.Close()
			internalError(w, errors.New("stored user item is invalid JSON"))
			return
		}
		changes = append(changes, map[string]any{"key": key, "value": value, "updated_at": updated})
		lastVersion = version
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		internalError(w, err)
		return
	}
	rows.Close()
	if hasMore {
		cursor = lastVersion
	} else {
		cursor = snapshotVersion
	}
	if err := readTx.Commit(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"cursor": cursor, "changes": changes, "conflicts": conflicts, "has_more": hasMore})
}

func validItemKey(k string) bool {
	if k == "profile" || k == "settings" || k == "test-clear" {
		return true
	}
	if len(k) == 0 || len(k) > 190 {
		return false
	}
	for _, prefix := range []string{"note:", "note-text:", "note-strokes:", "favorite:", "mastery:", "test:"} {
		if strings.HasPrefix(k, prefix) && len(k) > len(prefix) {
			for _, r := range k[len(prefix):] {
				if r < 0x20 || r == 0x7f {
					return false
				}
			}
			return true
		}
	}
	return false
}

func pageArgs(r *http.Request) (limit, offset int) {
	limit, _ = strconv.Atoi(r.URL.Query().Get("limit"))
	if limit < 1 || limit > 100 {
		limit = 10
	}
	offset, _ = strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}
	if offset > 1_000_000 {
		offset = 1_000_000
	}
	return
}

func (s *Server) listExperiences(w http.ResponseWriter, r *http.Request) {
	qid := strings.TrimSpace(r.URL.Query().Get("question_id"))
	if qid == "" || len(qid) > 80 {
		writeError(w, http.StatusBadRequest, "question_id 无效")
		return
	}
	limit, offset := pageArgs(r)
	var total int
	if err := s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM experiences WHERE question_id=?`, qid).Scan(&total); err != nil {
		internalError(w, err)
		return
	}
	id := getIdentity(r)
	order := `likes_count DESC,e.created_at DESC`
	if r.URL.Query().Get("sort") == "new" {
		order = `e.created_at DESC`
	}
	query := `SELECT e.id,e.question_id,COALESCE(NULLIF(u.nickname,''),e.nickname),e.content,e.created_at,e.updated_at,
		(SELECT COUNT(*) FROM experience_likes l WHERE l.experience_id=e.id) AS likes_count,
		EXISTS(SELECT 1 FROM experience_likes ml WHERE ml.experience_id=e.id AND ml.user_id=?) AS liked_by_me,
		(e.user_id=?) AS is_mine
		FROM experiences e JOIN users u ON u.id=e.user_id WHERE e.question_id=? ORDER BY ` + order + ` LIMIT ? OFFSET ?`
	rows, err := s.DB.QueryContext(r.Context(), query, id.UserID, id.UserID, qid, limit, offset)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0, limit)
	for rows.Next() {
		var eid, q, nickname, content string
		var created, updated int64
		var likes int
		var liked, isMine bool
		if err := rows.Scan(&eid, &q, &nickname, &content, &created, &updated, &likes, &liked, &isMine); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, map[string]any{"id": eid, "question_id": q, "nickname": nickname, "content": content, "created_at": created, "updated_at": updated, "likes_count": likes, "liked_by_me": liked, "is_mine": isMine})
	}
	if err := rows.Err(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
}

const experiencePopularityOrder = "likes_count DESC,e.created_at DESC,e.id DESC"

func (s *Server) myExperiences(w http.ResponseWriter, r *http.Request) {
	id := getIdentity(r)
	limit, offset := pageArgs(r)
	var total int
	if err := s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM experiences WHERE user_id=?`, id.UserID).Scan(&total); err != nil {
		internalError(w, err)
		return
	}
	query := `SELECT e.id,e.question_id,COALESCE(NULLIF(u.nickname,''),e.nickname),e.content,e.created_at,e.updated_at,
		(SELECT COUNT(*) FROM experience_likes l WHERE l.experience_id=e.id) AS likes_count,EXISTS(SELECT 1 FROM experience_likes ml WHERE ml.experience_id=e.id AND ml.user_id=?) AS liked_by_me
		FROM experiences e JOIN users u ON u.id=e.user_id WHERE e.user_id=? ORDER BY ` + experiencePopularityOrder + ` LIMIT ? OFFSET ?`
	rows, err := s.DB.QueryContext(r.Context(), query, id.UserID, id.UserID, limit, offset)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0, limit)
	for rows.Next() {
		var eid, q, n, c string
		var at, updated int64
		var likes int
		var liked bool
		if err := rows.Scan(&eid, &q, &n, &c, &at, &updated, &likes, &liked); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, map[string]any{"id": eid, "question_id": q, "nickname": n, "content": c, "created_at": at, "updated_at": updated, "likes_count": likes, "liked_by_me": liked})
	}
	if err := rows.Err(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
}

// communityExperiences lists experiences published by other users. The client
// loads this endpoint only after all of the current user's own experiences.
func (s *Server) communityExperiences(w http.ResponseWriter, r *http.Request) {
	id := getIdentity(r)
	limit, offset := pageArgs(r)
	var total int
	if err := s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM experiences WHERE user_id<>?`, id.UserID).Scan(&total); err != nil {
		internalError(w, err)
		return
	}
	query := `SELECT e.id,e.question_id,COALESCE(NULLIF(u.nickname,''),e.nickname),e.content,e.created_at,e.updated_at,
		(SELECT COUNT(*) FROM experience_likes l WHERE l.experience_id=e.id) AS likes_count,
		EXISTS(SELECT 1 FROM experience_likes ml WHERE ml.experience_id=e.id AND ml.user_id=?) AS liked_by_me,
		(e.user_id=?) AS is_mine
		FROM experiences e JOIN users u ON u.id=e.user_id WHERE e.user_id<>?
		ORDER BY ` + experiencePopularityOrder + ` LIMIT ? OFFSET ?`
	rows, err := s.DB.QueryContext(r.Context(), query, id.UserID, id.UserID, id.UserID, limit, offset)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0, limit)
	for rows.Next() {
		var eid, q, nickname, content string
		var created, updated int64
		var likes int
		var liked, isMine bool
		if err := rows.Scan(&eid, &q, &nickname, &content, &created, &updated, &likes, &liked, &isMine); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, map[string]any{"id": eid, "question_id": q, "nickname": nickname, "content": content, "created_at": created, "updated_at": updated, "likes_count": likes, "liked_by_me": liked, "is_mine": isMine})
	}
	if err := rows.Err(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
}

func (s *Server) createExperience(w http.ResponseWriter, r *http.Request) {
	var req struct {
		QuestionID string `json:"question_id"`
		Nickname   string `json:"nickname"`
		Content    string `json:"content"`
	}
	if !decodeJSON(w, r, &req, 16<<10) {
		return
	}
	req.QuestionID = strings.TrimSpace(req.QuestionID)
	req.Nickname = cleanText(req.Nickname, 60)
	req.Content = strings.TrimSpace(req.Content)
	if req.QuestionID == "" || len(req.QuestionID) > 80 || len([]rune(req.Content)) < 1 || len([]rune(req.Content)) > 2000 {
		writeError(w, http.StatusBadRequest, "心得内容或题目编号无效")
		return
	}
	id := getIdentity(r)
	pid, err := randomUUID()
	if err != nil {
		internalError(w, err)
		return
	}
	at := time.Now().UnixMilli()
	if _, err = s.DB.ExecContext(r.Context(), `INSERT INTO experiences(id,user_id,question_id,nickname,content,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`, pid, id.UserID, req.QuestionID, req.Nickname, req.Content, at, at); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": pid, "question_id": req.QuestionID, "nickname": req.Nickname, "content": req.Content, "created_at": at, "updated_at": at, "likes_count": 0, "liked_by_me": false})
}

func experienceID(path string) string {
	id := strings.TrimPrefix(path, "/api/experiences/")
	if id == "" || strings.Contains(id, "/") {
		return ""
	}
	return id
}
func (s *Server) updateExperience(w http.ResponseWriter, r *http.Request) {
	id := experienceID(r.URL.Path)
	if id == "" {
		writeError(w, 400, "心得编号无效")
		return
	}
	var req struct {
		Content string `json:"content"`
	}
	if !decodeJSON(w, r, &req, 8<<10) {
		return
	}
	req.Content = strings.TrimSpace(req.Content)
	if len([]rune(req.Content)) < 1 || len([]rune(req.Content)) > 2000 {
		writeError(w, 400, "心得内容长度应为 1—2000 字")
		return
	}
	who := getIdentity(r)
	res, err := s.DB.ExecContext(r.Context(), `UPDATE experiences SET content=?,updated_at=? WHERE id=? AND user_id=?`, req.Content, time.Now().UnixMilli(), id, who.UserID)
	if err != nil {
		internalError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, 404, "心得不存在或无权编辑")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}
func (s *Server) deleteExperience(w http.ResponseWriter, r *http.Request) {
	id := experienceID(r.URL.Path)
	if id == "" {
		writeError(w, 400, "心得编号无效")
		return
	}
	who := getIdentity(r)
	res, err := s.DB.ExecContext(r.Context(), `DELETE FROM experiences WHERE id=? AND user_id=?`, id, who.UserID)
	if err != nil {
		internalError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, 404, "心得不存在或无权删除")
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true})
}
func (s *Server) toggleExperienceLike(w http.ResponseWriter, r *http.Request) {
	if !strings.HasSuffix(r.URL.Path, "/like") {
		http.NotFound(w, r)
		return
	}
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/experiences/"), "/like")
	if id == "" || strings.Contains(id, "/") {
		writeError(w, 400, "心得编号无效")
		return
	}
	who := getIdentity(r)
	var exists int
	if err := s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM experiences WHERE id=?`, id).Scan(&exists); err != nil {
		internalError(w, err)
		return
	}
	if exists == 0 {
		writeError(w, 404, "心得不存在")
		return
	}
	res, err := s.DB.ExecContext(r.Context(), `INSERT IGNORE INTO experience_likes(experience_id,user_id,created_at) VALUES(?,?,?)`, id, who.UserID, time.Now().UnixMilli())
	if err != nil {
		internalError(w, err)
		return
	}
	inserted, _ := res.RowsAffected()
	liked := inserted > 0
	if !liked {
		if _, err = s.DB.ExecContext(r.Context(), `DELETE FROM experience_likes WHERE experience_id=? AND user_id=?`, id, who.UserID); err != nil {
			internalError(w, err)
			return
		}
	}
	var count int
	if err = s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM experience_likes WHERE experience_id=?`, id).Scan(&count); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"liked": liked, "likes_count": count})
}
func (s *Server) experienceLikes(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/experiences/")
	if !strings.HasSuffix(path, "/likes") {
		http.NotFound(w, r)
		return
	}
	id := strings.TrimSuffix(path, "/likes")
	if id == "" || strings.Contains(id, "/") {
		writeError(w, 400, "心得编号无效")
		return
	}
	rows, err := s.DB.QueryContext(r.Context(), `SELECT COALESCE(NULLIF(u.nickname,''),'匿名同学') FROM experience_likes l JOIN users u ON u.id=l.user_id WHERE l.experience_id=? ORDER BY l.created_at DESC LIMIT 100`, id)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]map[string]string, 0)
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, map[string]string{"nickname": n})
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

func (s *Server) getStudyTime(w http.ResponseWriter, r *http.Request) {
	who := getIdentity(r)
	var total int64
	err := s.DB.QueryRowContext(r.Context(), `SELECT total_ms FROM study_time WHERE user_id=?`, who.UserID).Scan(&total)
	if errors.Is(err, sql.ErrNoRows) {
		total = 0
	} else if err != nil {
		internalError(w, err)
		return
	}
	batchApplied := false
	if batchID := r.URL.Query().Get("batch_id"); batchID != "" && len(batchID) == 36 {
		if err := s.DB.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM study_time_batches WHERE user_id=? AND batch_id=?)`, who.UserID, batchID).Scan(&batchApplied); err != nil {
			internalError(w, err)
			return
		}
	}
	writeJSON(w, 200, map[string]any{"total_ms": total, "batch_applied": batchApplied})
}
func (s *Server) addStudyTime(w http.ResponseWriter, r *http.Request) {
	var req struct {
		DeltaMS int64  `json:"delta_ms"`
		BatchID string `json:"batch_id"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	if req.DeltaMS < 1 || req.DeltaMS > 60000 || len(req.BatchID) != 36 || strings.Count(req.BatchID, "-") != 4 {
		writeError(w, 400, "学习时长批次数据无效")
		return
	}
	who := getIdentity(r)
	tx, err := s.DB.BeginTx(r.Context(), nil)
	if err != nil {
		internalError(w, err)
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(r.Context(), `INSERT IGNORE INTO study_time_batches(user_id,batch_id,delta_ms,created_at) VALUES(?,?,?,?)`, who.UserID, req.BatchID, req.DeltaMS, time.Now().UnixMilli())
	if err != nil {
		internalError(w, err)
		return
	}
	inserted, _ := result.RowsAffected()
	if inserted > 0 {
		if _, err = tx.ExecContext(r.Context(), `INSERT INTO study_time(user_id,total_ms,updated_at) VALUES(?,?,?) ON DUPLICATE KEY UPDATE total_ms=total_ms+VALUES(total_ms),updated_at=VALUES(updated_at)`, who.UserID, req.DeltaMS, time.Now().UnixMilli()); err != nil {
			internalError(w, err)
			return
		}
	}
	if err = tx.Commit(); err != nil {
		internalError(w, err)
		return
	}
	var total int64
	if err = s.DB.QueryRowContext(r.Context(), `SELECT total_ms FROM study_time WHERE user_id=?`, who.UserID).Scan(&total); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"total_ms": total})
}

func (s *Server) createFeedback(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Nickname string `json:"nickname"`
		Email    string `json:"email"`
		Category string `json:"category"`
		Content  string `json:"content"`
	}
	if !decodeJSON(w, r, &req, 16<<10) {
		return
	}
	req.Nickname = cleanText(req.Nickname, 60)
	req.Email = strings.TrimSpace(req.Email)
	req.Category = cleanText(req.Category, 40)
	req.Content = strings.TrimSpace(req.Content)
	if len([]rune(req.Content)) < 1 || len([]rune(req.Content)) > 3000 {
		writeError(w, http.StatusBadRequest, "反馈内容不能为空，最多 3000 字")
		return
	}
	var userID any
	if id, ok := r.Context().Value(identityKey).(identity); ok {
		userID = id.UserID
	}
	pid, err := randomUUID()
	if err != nil {
		internalError(w, err)
		return
	}
	_, err = s.DB.ExecContext(r.Context(), `INSERT INTO feedback(id,user_id,nickname,email,category,content,created_at) VALUES(?,?,?,?,?,?,?)`, pid, userID, req.Nickname, req.Email, req.Category, req.Content, time.Now().UnixMilli())
	if err != nil {
		internalError(w, err)
		return
	}
	mailSent := s.notifyFeedback(req.Nickname, req.Email, req.Category, req.Content, pid)
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "id": pid, "notification_sent": mailSent})
}

func (s *Server) myFeedback(w http.ResponseWriter, r *http.Request) {
	id := getIdentity(r)
	limit, offset := pageArgs(r)
	var total int
	if err := s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM feedback WHERE user_id=?`, id.UserID).Scan(&total); err != nil {
		internalError(w, err)
		return
	}
	rows, err := s.DB.QueryContext(r.Context(), `SELECT id,category,content,status,created_at FROM feedback WHERE user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?`, id.UserID, limit, offset)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0, limit)
	for rows.Next() {
		var id, category, content, status string
		var createdAt int64
		if err := rows.Scan(&id, &category, &content, &status, &createdAt); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, map[string]any{"id": id, "category": category, "content": content, "status": status, "created_at": createdAt})
	}
	if err := rows.Err(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
}

func (s *Server) notifyFeedback(nickname, email, category, content, id string) bool {
	if !s.Cfg.FeedbackNotificationEnabled() {
		return false
	}
	to := s.Cfg.FeedbackNotificationTo
	body := fmt.Sprintf("收到新的法律学习本反馈\r\n编号：%s\r\n昵称：%s\r\n联系邮箱：%s\r\n类型：%s\r\n\r\n%s", id, nickname, email, category, content)
	msg := []byte("To: " + to + "\r\nFrom: " + s.Cfg.SMTPFrom + "\r\nSubject: [法律学习本] 新反馈\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n" + body)
	addr := net.JoinHostPort(s.Cfg.SMTPHost, s.Cfg.SMTPPort)
	var auth smtp.Auth
	if s.Cfg.SMTPUser != "" {
		auth = smtp.PlainAuth("", s.Cfg.SMTPUser, s.Cfg.SMTPPassword, s.Cfg.SMTPHost)
	}
	if err := smtp.SendMail(addr, auth, s.Cfg.SMTPFrom, []string{to}, msg); err != nil {
		log.Printf("send feedback notification failed id=%s: %v", id, err)
		return false
	}
	return true
}

type adminNoteFlags struct {
	text    bool
	strokes int
}

type adminNoteStats struct {
	notes          int
	annotatedNotes int
	strokes        int
	bytes          int64
}

type adminUser struct {
	ID             string `json:"id"`
	Nickname       string `json:"nickname"`
	Email          string `json:"email"`
	EmailVerified  bool   `json:"email_verified"`
	CreatedAt      int64  `json:"created_at"`
	Devices        int    `json:"devices"`
	LastSeen       int64  `json:"last_seen"`
	Notes          int    `json:"notes"`
	AnnotatedNotes int    `json:"annotated_notes"`
	Strokes        int    `json:"strokes"`
	NoteBytes      int64  `json:"note_bytes"`
	StudyTimeMS    int64  `json:"study_time_ms"`
}

type adminDevice struct {
	ID        string `json:"id"`
	UserID    string `json:"user_id"`
	Nickname  string `json:"nickname"`
	Email     string `json:"email"`
	CreatedAt int64  `json:"created_at"`
	LastSeen  int64  `json:"last_seen"`
	UserAgent string `json:"user_agent"`
}

// sortAdminUsers sorts every data column shown in the user table. The admin
// list is already scanning all note records to calculate per-user statistics,
// so sorting the enriched result in memory keeps pagination and sorting
// consistent for derived note counters as well as database-backed fields.
func sortAdminUsers(items []adminUser, key string) {
	desc := strings.HasSuffix(key, "_desc")
	field := strings.TrimSuffix(strings.TrimSuffix(key, "_desc"), "_asc")
	allowed := map[string]bool{
		"nickname": true, "email": true, "created_at": true, "devices": true,
		"last_seen": true, "notes": true, "annotated_notes": true,
		"strokes": true, "note_bytes": true, "study_time_ms": true,
	}
	if !allowed[field] {
		field, desc = "last_seen", true
	}
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		cmp := 0
		switch field {
		case "nickname":
			cmp = strings.Compare(strings.ToLower(a.Nickname), strings.ToLower(b.Nickname))
		case "email":
			cmp = strings.Compare(strings.ToLower(a.Email), strings.ToLower(b.Email))
		case "created_at":
			cmp = compareInt64(a.CreatedAt, b.CreatedAt)
		case "devices":
			cmp = compareInt64(int64(a.Devices), int64(b.Devices))
		case "last_seen":
			cmp = compareInt64(a.LastSeen, b.LastSeen)
		case "notes":
			cmp = compareInt64(int64(a.Notes), int64(b.Notes))
		case "annotated_notes":
			cmp = compareInt64(int64(a.AnnotatedNotes), int64(b.AnnotatedNotes))
		case "strokes":
			cmp = compareInt64(int64(a.Strokes), int64(b.Strokes))
		case "note_bytes":
			cmp = compareInt64(a.NoteBytes, b.NoteBytes)
		case "study_time_ms":
			cmp = compareInt64(a.StudyTimeMS, b.StudyTimeMS)
		}
		if cmp == 0 {
			return a.ID < b.ID
		}
		if desc {
			return cmp > 0
		}
		return cmp < 0
	})
}

func compareInt64(a, b int64) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

func adminDeviceOrder(key string) string {
	switch key {
	case "nickname_asc":
		return "u.nickname ASC, d.id ASC"
	case "nickname_desc":
		return "u.nickname DESC, d.id ASC"
	case "email_asc":
		return "COALESCE(u.email,'') ASC, d.id ASC"
	case "email_desc":
		return "COALESCE(u.email,'') DESC, d.id ASC"
	case "id_asc":
		return "d.id ASC"
	case "id_desc":
		return "d.id DESC"
	case "user_agent_asc":
		return "d.user_agent ASC, d.id ASC"
	case "user_agent_desc":
		return "d.user_agent DESC, d.id ASC"
	case "created_at_asc":
		return "d.created_at ASC, d.id ASC"
	case "created_at_desc":
		return "d.created_at DESC, d.id ASC"
	case "last_seen_asc":
		return "d.last_seen ASC, d.id ASC"
	default:
		return "d.last_seen DESC, d.id ASC"
	}
}

// collectAdminNoteStats counts one logical note per question. The v1 `note:`
// record is still recognized, while current clients store text and strokes
// independently to prevent editing one from overwriting the other.
func (s *Server) collectAdminNoteStats(ctx context.Context) (map[string]adminNoteStats, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT user_id,item_key,value_json FROM user_items WHERE item_key LIKE 'note:%' OR item_key LIKE 'note-text:%' OR item_key LIKE 'note-strokes:%'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type logicalNote struct {
		text    bool
		strokes int
	}
	byUser := make(map[string]map[string]*logicalNote)
	bytesByUser := make(map[string]int64)
	for rows.Next() {
		var userID, key, raw string
		if err := rows.Scan(&userID, &key, &raw); err != nil {
			return nil, err
		}
		bytesByUser[userID] += int64(len(raw))
		qid := ""
		if strings.HasPrefix(key, "note-text:") {
			qid = strings.TrimPrefix(key, "note-text:")
		}
		if strings.HasPrefix(key, "note-strokes:") {
			qid = strings.TrimPrefix(key, "note-strokes:")
		}
		if strings.HasPrefix(key, "note:") {
			qid = strings.TrimPrefix(key, "note:")
		}
		if qid == "" {
			continue
		}
		if byUser[userID] == nil {
			byUser[userID] = make(map[string]*logicalNote)
		}
		if byUser[userID][qid] == nil {
			byUser[userID][qid] = &logicalNote{}
		}
		entry := byUser[userID][qid]
		switch {
		case strings.HasPrefix(key, "note-text:"):
			var text string
			if json.Unmarshal([]byte(raw), &text) == nil && strings.TrimSpace(text) != "" {
				entry.text = true
			}
		case strings.HasPrefix(key, "note-strokes:"):
			var paths []struct {
				Deleted bool `json:"deleted"`
			}
			if json.Unmarshal([]byte(raw), &paths) != nil {
				var payload struct {
					Strokes []struct {
						Deleted bool `json:"deleted"`
					} `json:"strokes"`
				}
				_ = json.Unmarshal([]byte(raw), &payload)
				paths = payload.Strokes
			}
			active := 0
			for _, stroke := range paths {
				if !stroke.Deleted {
					active++
				}
			}
			if active > entry.strokes {
				entry.strokes = active
			}
		case strings.HasPrefix(key, "note:"):
			var legacy struct {
				Text    string            `json:"text"`
				Strokes []json.RawMessage `json:"strokes"`
			}
			if json.Unmarshal([]byte(raw), &legacy) == nil {
				if strings.TrimSpace(legacy.Text) != "" {
					entry.text = true
				}
				if len(legacy.Strokes) > entry.strokes {
					entry.strokes = len(legacy.Strokes)
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make(map[string]adminNoteStats, len(byUser))
	for userID, notes := range byUser {
		stat := adminNoteStats{bytes: bytesByUser[userID]}
		for _, note := range notes {
			if note.text || note.strokes > 0 {
				stat.notes++
			}
			if note.strokes > 0 {
				stat.annotatedNotes++
			}
			stat.strokes += note.strokes
		}
		out[userID] = stat
	}
	return out, nil
}

func (s *Server) adminOverview(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	var users, devices, activeDevices, experiences, feedback, feedbackNew, studyMillis int64
	queries := []struct {
		query string
		dest  *int64
	}{
		{`SELECT COUNT(*) FROM users`, &users},
		{`SELECT COUNT(*) FROM devices`, &devices},
		{`SELECT COUNT(*) FROM devices WHERE last_seen>=?`, &activeDevices},
		{`SELECT COUNT(*) FROM experiences`, &experiences},
		{`SELECT COUNT(*) FROM feedback`, &feedback},
		{`SELECT COUNT(*) FROM feedback WHERE status='new'`, &feedbackNew},
		{`SELECT COALESCE(SUM(total_ms),0) FROM study_time`, &studyMillis},
	}
	for i, item := range queries {
		var err error
		if i == 2 {
			err = s.DB.QueryRowContext(ctx, item.query, time.Now().Add(-24*time.Hour).UnixMilli()).Scan(item.dest)
		} else {
			err = s.DB.QueryRowContext(ctx, item.query).Scan(item.dest)
		}
		if err != nil {
			internalError(w, err)
			return
		}
	}
	notes, err := s.collectAdminNoteStats(ctx)
	if err != nil {
		internalError(w, err)
		return
	}
	var noteCount, annotatedCount, strokeCount int64
	var noteBytes int64
	for _, stat := range notes {
		noteCount += int64(stat.notes)
		annotatedCount += int64(stat.annotatedNotes)
		strokeCount += int64(stat.strokes)
		noteBytes += stat.bytes
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"users": users, "devices": devices, "active_devices_24h": activeDevices,
		"notes": noteCount, "annotated_notes": annotatedCount, "strokes": strokeCount,
		"note_storage_bytes": noteBytes, "experiences": experiences,
		"feedback": feedback, "feedback_new": feedbackNew, "study_time_ms": studyMillis,
		"generated_at": time.Now().UnixMilli(),
	})
}

func (s *Server) adminUsers(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit < 1 || limit > 100 {
		limit = 20
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	} else if offset > 10_000_000 {
		offset = 10_000_000
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT u.id,u.nickname,COALESCE(u.email,''),u.email_verified,u.created_at,
		(SELECT COUNT(*) FROM devices d WHERE d.user_id=u.id),
		(SELECT COALESCE(MAX(d.last_seen),0) FROM devices d WHERE d.user_id=u.id),
		COALESCE((SELECT total_ms FROM study_time st WHERE st.user_id=u.id),0)
		FROM users u`)
	if err != nil {
		internalError(w, err)
		return
	}
	items := make([]adminUser, 0)
	for rows.Next() {
		var item adminUser
		if err := rows.Scan(&item.ID, &item.Nickname, &item.Email, &item.EmailVerified, &item.CreatedAt, &item.Devices, &item.LastSeen, &item.StudyTimeMS); err != nil {
			rows.Close()
			internalError(w, err)
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		internalError(w, err)
		return
	}
	rows.Close()
	noteStats, err := s.collectAdminNoteStats(ctx)
	if err != nil {
		internalError(w, err)
		return
	}
	for i := range items {
		if stat, ok := noteStats[items[i].ID]; ok {
			items[i].Notes = stat.notes
			items[i].AnnotatedNotes = stat.annotatedNotes
			items[i].Strokes = stat.strokes
			items[i].NoteBytes = stat.bytes
		}
	}
	sortAdminUsers(items, r.URL.Query().Get("sort"))
	total := len(items)
	start := offset
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}
	writeJSON(w, http.StatusOK, map[string]any{"total": total, "limit": limit, "offset": offset, "items": items[start:end]})
}

func (s *Server) adminDevices(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	limit, offset := pageArgs(r)
	if strings.TrimSpace(r.URL.Query().Get("limit")) == "" {
		limit = 20
	}
	sortOrder := adminDeviceOrder(r.URL.Query().Get("sort"))
	var total int64
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM devices`).Scan(&total); err != nil {
		internalError(w, err)
		return
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT d.id,d.user_id,u.nickname,COALESCE(u.email,''),d.created_at,d.last_seen,d.user_agent
		FROM devices d JOIN users u ON u.id=d.user_id
		ORDER BY `+sortOrder+` LIMIT ? OFFSET ?`, limit, offset)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]adminDevice, 0, limit)
	for rows.Next() {
		var item adminDevice
		if err := rows.Scan(&item.ID, &item.UserID, &item.Nickname, &item.Email, &item.CreatedAt, &item.LastSeen, &item.UserAgent); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"total": total, "limit": limit, "offset": offset, "items": items})
}

func (s *Server) adminResetRecoveryCode(w http.ResponseWriter, r *http.Request) {
	userID := strings.TrimPrefix(r.URL.Path, "/api/admin/users/")
	const suffix = "/recovery-code"
	if !strings.HasSuffix(userID, suffix) {
		http.NotFound(w, r)
		return
	}
	userID = strings.TrimSuffix(userID, suffix)
	if userID == "" || strings.Contains(userID, "/") {
		writeError(w, http.StatusBadRequest, "用户编号无效")
		return
	}
	code, err := randomRecoveryCode()
	if err != nil {
		internalError(w, err)
		return
	}
	encrypted, err := encryptRecoveryCode(s.Cfg.AppSecret, code)
	if err != nil {
		internalError(w, err)
		return
	}
	res, err := s.DB.ExecContext(r.Context(), `UPDATE users SET recovery_hash=?,recovery_code_ciphertext=? WHERE id=?`, hash(code), encrypted, userID)
	if err != nil {
		internalError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, http.StatusNotFound, "用户不存在")
		return
	}
	log.Printf("admin reset recovery code user=%s", userID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "recovery_code": code})
}

func (s *Server) updateAdminUser(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/admin/users/")
	const suffix = "/study-time"
	if !strings.HasSuffix(path, suffix) {
		http.NotFound(w, r)
		return
	}
	userID := strings.TrimSuffix(path, suffix)
	if userID == "" || strings.Contains(userID, "/") {
		writeError(w, 400, "用户编号无效")
		return
	}
	var req struct {
		TotalMS int64 `json:"total_ms"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	if req.TotalMS < 0 || req.TotalMS > 1000*365*24*60*60*1000 {
		writeError(w, 400, "学习时长数值无效")
		return
	}
	res, err := s.DB.ExecContext(r.Context(), `INSERT INTO study_time(user_id,total_ms,updated_at) VALUES(?,?,?) ON DUPLICATE KEY UPDATE total_ms=VALUES(total_ms),updated_at=VALUES(updated_at)`, userID, req.TotalMS, time.Now().UnixMilli())
	if err != nil {
		internalError(w, err)
		return
	}
	_ = res
	writeJSON(w, 200, map[string]any{"ok": true, "total_ms": req.TotalMS})
}

func (s *Server) admin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.Cfg.AdminToken == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Admin-Token")), []byte(s.Cfg.AdminToken)) != 1 {
			writeError(w, http.StatusForbidden, "forbidden")
			return
		}
		next(w, r)
	}
}
func (s *Server) listFeedback(w http.ResponseWriter, r *http.Request) {
	rows, err := s.DB.QueryContext(r.Context(), `SELECT id,nickname,email,category,content,status,created_at FROM feedback ORDER BY created_at DESC LIMIT 500`)
	if err != nil {
		internalError(w, err)
		return
	}
	defer rows.Close()
	items := make([]map[string]any, 0)
	for rows.Next() {
		var id, n, e, c, content, status string
		var at int64
		if err := rows.Scan(&id, &n, &e, &c, &content, &status, &at); err != nil {
			internalError(w, err)
			return
		}
		items = append(items, map[string]any{"id": id, "nickname": n, "email": e, "category": c, "content": content, "status": status, "created_at": at})
	}
	writeJSON(w, http.StatusOK, items)
}
func (s *Server) updateFeedback(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/api/admin/feedback/")
	if id == "" || strings.Contains(id, "/") {
		writeError(w, http.StatusBadRequest, "反馈编号无效")
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	if req.Status != "new" && req.Status != "reviewing" && req.Status != "resolved" && req.Status != "rejected" {
		writeError(w, http.StatusBadRequest, "状态无效")
		return
	}
	res, err := s.DB.ExecContext(r.Context(), `UPDATE feedback SET status=? WHERE id=?`, req.Status, id)
	if err != nil {
		internalError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		writeError(w, http.StatusNotFound, "记录不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) requestBindEmail(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !validEmail(email) {
		writeError(w, http.StatusBadRequest, "邮箱地址格式不正确")
		return
	}
	id := getIdentity(r)
	var currentEmail string
	var verified bool
	if err := s.DB.QueryRowContext(r.Context(), `SELECT COALESCE(email,''),email_verified FROM users WHERE id=?`, id.UserID).Scan(&currentEmail, &verified); err != nil {
		internalError(w, err)
		return
	}
	if verified && strings.EqualFold(strings.TrimSpace(currentEmail), email) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "already_bound": true, "email": currentEmail})
		return
	}
	s.issueEmailCode(w, r, email, "bind", id.UserID)
}
func (s *Server) verifyBindEmail(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
		Code  string `json:"code"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	id := getIdentity(r)
	if !s.consumeEmailCode(r, email, "bind", req.Code, id.UserID) {
		writeError(w, http.StatusUnauthorized, "验证码错误或已过期")
		return
	}
	_, err := s.DB.ExecContext(r.Context(), `UPDATE users SET email=?,email_verified=1 WHERE id=?`, email, id.UserID)
	if err != nil {
		if strings.Contains(err.Error(), "Duplicate entry") || strings.Contains(err.Error(), "Error 1062") {
			writeError(w, http.StatusConflict, "该邮箱已绑定其他账号")
			return
		}
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "email": email, "verified": true})
}
func (s *Server) requestEmailRecovery(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !validEmail(email) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	var userID string
	err := s.DB.QueryRowContext(r.Context(), `SELECT id FROM users WHERE email=? AND email_verified=1`, email).Scan(&userID)
	if err == nil {
		s.issueEmailCode(w, r, email, "recover", userID)
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
func (s *Server) verifyEmailRecovery(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
		Code  string `json:"code"`
	}
	if !decodeJSON(w, r, &req, 4096) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	var userID string
	if !s.consumeEmailCode(r, email, "recover", req.Code, "") {
		writeError(w, http.StatusUnauthorized, "验证码错误或已过期")
		return
	}
	err := s.DB.QueryRowContext(r.Context(), `SELECT id FROM users WHERE email=? AND email_verified=1`, email).Scan(&userID)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "邮箱尚未绑定或账号不可恢复")
		return
	}
	code, err := randomRecoveryCode()
	if err != nil {
		internalError(w, err)
		return
	}
	id := getIdentity(r)
	tx, err := s.DB.BeginTx(r.Context(), nil)
	if err != nil {
		internalError(w, err)
		return
	}
	defer tx.Rollback()
	encrypted, encErr := encryptRecoveryCode(s.Cfg.AppSecret, code)
	if encErr != nil {
		internalError(w, encErr)
		return
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE users SET recovery_hash=?,recovery_code_ciphertext=? WHERE id=?`, hash(code), encrypted, userID); err != nil {
		internalError(w, err)
		return
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE devices SET user_id=?,last_seen=? WHERE id=?`, userID, time.Now().UnixMilli(), id.DeviceID); err != nil {
		internalError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "recovery_code": code, "user_id": userID})
}

func (s *Server) issueEmailCode(w http.ResponseWriter, r *http.Request, email, purpose, userID string) {
	if !s.Cfg.SMTPEnabled() {
		writeError(w, http.StatusServiceUnavailable, "服务器尚未配置 SMTP 邮件服务")
		return
	}
	now := time.Now().UnixMilli()
	ip := requestClientIP(r)
	_, _ = s.DB.ExecContext(r.Context(), `DELETE FROM email_code_send_attempts WHERE created_at<?`, now-24*60*60*1000)
	var recent, hourlyEmail, hourlyIP int
	_ = s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM email_code_send_attempts WHERE email=? AND purpose=? AND created_at>?`, email, purpose, now-60*1000).Scan(&recent)
	_ = s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM email_code_send_attempts WHERE email=? AND created_at>?`, email, now-60*60*1000).Scan(&hourlyEmail)
	_ = s.DB.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM email_code_send_attempts WHERE client_ip=? AND created_at>?`, ip, now-60*60*1000).Scan(&hourlyIP)
	if recent > 0 || hourlyEmail >= 3 || hourlyIP >= 10 {
		writeError(w, http.StatusTooManyRequests, "验证码发送过于频繁：同一邮箱每分钟最多一次、每小时最多三次；同一网络地址每小时最多十次。")
		return
	}
	if _, err := s.DB.ExecContext(r.Context(), `INSERT INTO email_code_send_attempts(email,purpose,client_ip,created_at) VALUES(?,?,?,?)`, email, purpose, ip, now); err != nil {
		internalError(w, err)
		return
	}
	raw := make([]byte, 4)
	if _, err := rand.Read(raw); err != nil {
		internalError(w, err)
		return
	}
	code := fmt.Sprintf("%06d", (int(raw[0])<<16|int(raw[1])<<8|int(raw[2]))%1000000)
	if _, err := s.DB.ExecContext(r.Context(), `INSERT INTO email_codes(email,purpose,user_id,code_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)`, email, purpose, nullIfEmpty(userID), emailCodeHash(s.Cfg.AppSecret, email, purpose, code), now+10*60*1000, now); err != nil {
		internalError(w, err)
		return
	}
	subject := "Law Study Verification Code"
	body := fmt.Sprintf("你的验证码是：%s\r\n\r\n验证码 10 分钟内有效。若非本人操作，请忽略此邮件。", code)
	msg := []byte("To: " + email + "\r\nFrom: " + s.Cfg.SMTPFrom + "\r\nSubject: " + subject + "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n" + body)
	addr := net.JoinHostPort(s.Cfg.SMTPHost, s.Cfg.SMTPPort)
	var auth smtp.Auth
	if s.Cfg.SMTPUser != "" {
		auth = smtp.PlainAuth("", s.Cfg.SMTPUser, s.Cfg.SMTPPassword, s.Cfg.SMTPHost)
	}
	if err := smtp.SendMail(addr, auth, s.Cfg.SMTPFrom, []string{email}, msg); err != nil {
		_, _ = s.DB.ExecContext(r.Context(), `DELETE FROM email_codes WHERE email=? AND purpose=?`, email, purpose)
		log.Printf("send email failed purpose=%s: %v", purpose, err)
		writeError(w, http.StatusBadGateway, "邮件发送失败，请检查 SMTP 配置")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "expires_in": 600})
}

func requestClientIP(r *http.Request) string {
	remote, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil {
		if ip := net.ParseIP(remote); ip != nil && ip.IsLoopback() {
			// The deployment Nginx listens on the same host and overwrites X-Real-IP.
			if forwarded := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Real-IP"))); forwarded != nil {
				return forwarded.String()
			}
		}
		if ip := net.ParseIP(remote); ip != nil {
			return ip.String()
		}
	}
	return "unknown"
}

func (s *Server) consumeEmailCode(r *http.Request, email, purpose, code, userID string) bool {
	if !validEmail(email) || len(code) != 6 {
		return false
	}
	var stored string
	var rowUser sql.NullString
	var expires int64
	var attempts int
	err := s.DB.QueryRowContext(r.Context(), `SELECT code_hash,user_id,expires_at,attempts FROM email_codes WHERE email=? AND purpose=? ORDER BY id DESC LIMIT 1`, email, purpose).Scan(&stored, &rowUser, &expires, &attempts)
	if err != nil || time.Now().UnixMilli() > expires || attempts >= 5 {
		return false
	}
	if !constantEqual(stored, emailCodeHash(s.Cfg.AppSecret, email, purpose, code)) {
		_, _ = s.DB.ExecContext(r.Context(), `UPDATE email_codes SET attempts=attempts+1 WHERE email=? AND purpose=? ORDER BY id DESC LIMIT 1`, email, purpose)
		return false
	}
	if userID != "" && (!rowUser.Valid || rowUser.String != userID) {
		return false
	}
	_, _ = s.DB.ExecContext(r.Context(), `DELETE FROM email_codes WHERE email=? AND purpose=?`, email, purpose)
	return true
}

func (s *Server) staticFiles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.NotFound(w, r)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "" {
		path = "index.html"
	} else if path == "admin" || path == "admin/" {
		path = "admin.html"
	}
	if strings.Contains(path, "..") || strings.HasPrefix(path, ".") {
		http.NotFound(w, r)
		return
	}
	data, err := webFiles.ReadFile("web/" + path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	typ := mime.TypeByExtension("." + fileExt(path))
	if strings.HasSuffix(path, ".webmanifest") {
		typ = "application/manifest+json; charset=utf-8"
	}
	if typ == "" {
		if strings.HasSuffix(path, ".js") {
			typ = "text/javascript; charset=utf-8"
		} else if strings.HasSuffix(path, ".webmanifest") {
			typ = "application/manifest+json; charset=utf-8"
		} else if strings.HasSuffix(path, ".json") {
			typ = "application/json; charset=utf-8"
		} else {
			typ = "application/octet-stream"
		}
	}
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	if r.Method == http.MethodGet {
		_, _ = w.Write(data)
	}
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any, max int64) bool {
	r.Body = http.MaxBytesReader(w, r.Body, max)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		writeError(w, http.StatusBadRequest, "请求 JSON 格式无效或内容过大")
		return false
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		writeError(w, http.StatusBadRequest, "请求中包含多余内容")
		return false
	}
	return true
}
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write json: %v", err)
	}
}
func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, apiError{Detail: msg})
}
func internalError(w http.ResponseWriter, err error) {
	log.Printf("internal error: %v", err)
	writeError(w, http.StatusInternalServerError, "服务端处理失败")
}
func method(w http.ResponseWriter, r *http.Request, want string) bool {
	if r.Method != want {
		w.Header().Set("Allow", want)
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return false
	}
	return true
}
func getIdentity(r *http.Request) identity {
	id, _ := r.Context().Value(identityKey).(identity)
	return id
}
func contextWithIdentity(r *http.Request, id identity) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), identityKey, id))
}
func emailCodeHash(secret, email, purpose, code string) string {
	m := hmac.New(sha256.New, []byte(secret))
	_, _ = m.Write([]byte(email + ":" + purpose + ":" + code))
	return hex.EncodeToString(m.Sum(nil))
}
func hash(s string) string           { v := sha256.Sum256([]byte(s)); return hex.EncodeToString(v[:]) }
func constantEqual(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }
func randomToken(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
func randomRecoveryCode() (string, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return strings.TrimRight(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b), "="), nil
}
func normalizeRecoveryCode(s string) string {
	s = strings.ToUpper(strings.TrimSpace(s))
	return strings.NewReplacer("-", "", " ", "", "\n", "", "\r", "").Replace(s)
}
func randomUUID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	v := hex.EncodeToString(b)
	return v[:8] + "-" + v[8:12] + "-" + v[12:16] + "-" + v[16:20] + "-" + v[20:], nil
}
func validEmail(v string) bool {
	if len(v) > 254 {
		return false
	}
	a, err := mail.ParseAddress(v)
	return err == nil && strings.EqualFold(a.Address, v) && strings.Contains(v, ".")
}
func cleanText(s string, max int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}
func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}
func randomNicknameServer() string {
	adjectives := []string{"认真", "沉稳", "好学", "敏锐", "自律", "踏实", "清醒", "专注", "从容", "勤勉", "理性", "坚韧"}
	nouns := []string{"白鹭", "松鼠", "海獭", "山雀", "青竹", "星河", "小鹿", "云杉", "鲸鱼", "石榴", "远山", "月桂"}
	b := make([]byte, 2)
	_, _ = rand.Read(b)
	return adjectives[int(b[0])%len(adjectives)] + nouns[int(b[1])%len(nouns)] + fmt.Sprintf("%02d", b[0])
}
func fileExt(s string) string {
	if i := strings.LastIndexByte(s, '.'); i >= 0 {
		return s[i+1:]
	}
	return ""
}
func contextWithTimeout(r *http.Request, d time.Duration) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), d)
}
