# UCAS Evaluation Assistant · 国科大评教助手

通过 Edge 中的 Tampermonkey，在已经登录的国科大选课系统里复用自己填写的评价模板。脚本仅在 https://jwxk.ucas.ac.cn/evaluate/* 运行。

## 让 Agent 帮你配置

把下面这段话发给可以操作 Edge 的 Agent。你可以先自行登录国科大选课系统。

> 请帮我配置国科大评教助手 https://github.com/RuitianXu/UCAS-Evaluation-Assistant 。先检查 Edge 里已经安装的组件，告诉我缺少哪些步骤和权限，等我同意后再安装或导入。请打开本学期的教师评价列表，确认助手面板可用，再问我第一项的评分和评语。我会核对表单、输入验证码并点击保存。

## 手动安装

1. 在 Edge 安装 Tampermonkey。如果它提示「允许用户脚本」，请在扩展详情页核对并启用 Tampermonkey 专用开关。[Edge 官方扩展商店](https://microsoftedge.microsoft.com/addons/detail/iikmkjmpaadaobahmlepeloendndfphd)
2. 打开脚本安装链接，在 Tampermonkey 中确认「安装」或「更新」。也可以在管理面板的「实用工具」中导入已下载的 `.user.js` 文件。[直接打开安装或更新](https://raw.githubusercontent.com/RuitianXu/UCAS-Evaluation-Assistant/main/ucas-evaluation-assistant.user.js)
3. 登录国科大选课系统，打开或刷新本学期的「评估课程」列表。右下角出现助手面板即表示配置完成。

## 开始评价

1. 从列表打开一项待评价条目，以便记录保存前的状态。
2. 选「配置第一份评价」，按实际体验选择统一评分和输入评语。也可以预览并选用通用评语。点击「应用到当前表单」一次填入。默认仅应用到本次，如需复用可在同一步选择保存范围。
3. 想逐题设置模板时，打开「编辑评分和评语模板」。切换范围时草稿保留在当前页面。已保存的模板可直接用「填充模板」应用到新表单，原表单已有内容会保留。
4. 查看面板的评分、评语和附加题完成度，补齐缺失项。核对原表单，手动输入验证码，再点击教务系统的「保存」。
5. 列表确认条目已评价后，助手会打开下一项。如果当前页显示错误，按提示修正后重新保存。如果教务系统提示已保存且仍停在表单，可用「返回评价列表核对状态」。中断后重新打开列表即可继续，进度以教务系统为准。

## 模板范围

| 范围 | 适用对象 |
| --- | --- |
| 全局 | 同类问卷中的匹配题目 |
| 本课程 | 当前学期当前课程中的匹配题目 |
| 本课程的当前教师 | 当前学期、课程和教师的组合 |

每道题优先采用最具体范围中的设置。快速配置里输入的内容优先应用到本次的空白项。空白模板字段继承较上一级范围，均为空时可手动填写。课程问卷和教师问卷分别保存模板。

通用评语为「最喜欢什么」和「意见和建议」提供两条可预览的文本，每条超过 15 个汉字。教师和课程问卷分别记住启用状态。点击「填充模板」时优先采用自定义内容，通用评语用于没有自定义内容的空白字段。学习时长、出勤等需要结合实际情况回答的问题由你填写。

模板保存在 Tampermonkey 的脚本存储中。当前标签页的列表状态和保存尝试记录使用会话存储。脚本没有额外的网络请求，也不读取或保存账号密码、验证码、Cookie 或表单令牌。提交使用网页原有的「保存」按钮。

## Agent harness 接入

### 首次使用先确认安装

先查看已登录的评价页是否出现助手面板。若缺少面板，检查 Tampermonkey 是否已安装、是否允许运行用户脚本，以及本脚本是否已启用。把可预见且缺少的步骤和相关权限一起告诉用户，等用户同意后再执行。Tampermonkey 可能要求跨站访问，项目脚本的匹配范围是国科大评教页。浏览器出现尚未获授权的权限时，向用户说明并等待确认。跳过安装时可继续使用原网页。配置后回到原登录标签页，刷新评价列表，确认面板和待评价数量可读。[Edge 官方扩展商店](https://microsoftedge.microsoft.com/addons/detail/iikmkjmpaadaobahmlepeloendndfphd)

首次询问可用以下话术，并根据检查结果只保留需要执行的操作。

> 当前浏览器还没有启用国科大评教助手。你是否同意从 Edge 官方商店安装 Tampermonkey，并导入本项目的评教脚本？浏览器会显示扩展所需权限。你也可以继续使用原网页表单。

### 页面控件

在同一个已登录且启用脚本的浏览器标签页中操作。面板根节点为 `#ucas-evaluation-assistant[data-api-version="1"]`，通过根节点的 `shadowRoot` 读取或操作内部控件。支持穿透开放 Shadow DOM 的浏览器工具可以直接按以下属性定位。

| 用途 | DOM 属性 |
| --- | --- |
| 判断页面与问卷类型 | 根节点的 `data-page` 为 `list` 或 `form`，`data-kind` 为 `teacher` 或 `course` |
| 读取列表与打开下一项 | 条目带 `data-ucas-entry="pending"`、`done` 或 `unavailable`，课程和教师分别在 `data-course` 与 `data-teacher`。可打开的待评价链接带 `data-ucas-action="open-pending"` |
| 配置当前表单 | `data-ucas-action` 为 `open-quick-setup`、`quick-score`、`quick-comment`、`quick-generic`、`quick-scope` 和 `apply-current`。统一评分值为 `1` 至 `5`，复用范围空值表示仅当前表单，`1` 表示本课程，`0` 表示同类问卷全局。仅在用户明确要求复用时设置范围 |
| 编辑并保存用户模板 | `data-ucas-action` 为 `scope`、`open-template`、`score-field`、`comment-field` 或 `save-template`。逐题控件同时带 `data-question`，评分值为 `1` 至 `5`，空值继承上级 |
| 预览与启用通用评语 | 展开快速配置后，可定位 `preview-generic` 预览。`quick-generic` 用于当前应用，`use-generic` 为同类问卷持久偏好。以用户对预览内容的选择为准 |
| 填充并读取结果 | `fill-template` 应用已存模板。`data-state` 为 `setup` 时先完成快速配置，为 `incomplete` 时读取带 `data-ucas-missing`、`data-question` 和 `data-reason` 的明细，为 `review` 时交给用户核对。根节点的 `data-scores-complete`、`data-scores-total`、`data-comments-complete`、`data-comments-total` 为当前实际完成度。`data-filled-scores` 和 `data-filled-comments` 为本次新增数量 |
| 等待人工保存并核对结果 | `save-pending` 等待结果，`save-error` 提示修正原表单，`save-unconfirmed` 表示需要查看教务系统提示。`data-previous-save="confirmed"` 表示已用列表状态确认上一项。若网页提示已保存，可用 `return-list` 返回核对 |

建议按「打开待评价项 → 应用已有模板 → 交给用户核对、输入验证码和原生保存」连接流程。下一表单打开后可继续应用同一模板。人机交接时保留在当前表单，等用户完成保存再读取结果。

## 适配与验收

- 已在登录的 Edge 中检查课程和教师评价入口、列表状态、表单节点及原生保存按钮。教师表单有 21 项五级评分和 2 个文本框。课程表单有 22 项五级评分、5 个文本框，以及需手填的独立单选题和多选题。
- 自动切换依赖列表提供可识别的条目链接和明确的状态变化。更新已评价条目时，列表状态保持「已评价」，请用教务系统页面的保存提示核对结果。
- 已在登录的 Edge 中验证脚本能够安装，教师列表和表单面板能够加载。真实提交由用户操作。验证码错误后的恢复和成功后自动切换在教务系统中仍待实测。

在项目目录运行以下命令即可验证，项目没有 npm 依赖。

~~~sh
node --check ucas-evaluation-assistant.user.js
node --test
~~~
