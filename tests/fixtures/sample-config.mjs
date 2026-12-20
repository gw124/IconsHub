/**
 * 测试用固定配置夹具（默认模板）。
 * 线上 config.yml 会被管理员在 /admin/ 中修改（标题、默认线路、字体会被用户保存），
 * 因此单元测试不应锁定仓库当前 config.yml 的可变展示值；只对真实文件做“可解析 / 可生成”的冒烟检查。
 */
export const SAMPLE_CONFIG_YAML = `site:
  title: "Icons Hub"
  description: "提供在线图标链接，用于个人NAS设备显示使用，禁止用于商业用途"
deployment:
  branch: "Web"
  domain: "icons.gw124.com"
copyright:
  startDate: "2025-01-01"
  autoRange: true
footer:
  websiteText: "ICONS.GW124.COM"
  websiteUrl: "https://github.com/GWen124/IconsHub"
footer-social:
  secondLineEnabled: true
  links:
    - name: "Github"
      url: "https://github.com/GWen124"
      icon: "Github"
      enabled: true
    - name: "Blog"
      url: "https://blog.gw124.com/"
      icon: "Blog"
      enabled: true
    - name: "Email"
      url: "mailto:admin@gw124.com"
      icon: "Envelope"
      enabled: true
    - name: "Telegram"
      url: "https://t.me/WenGe124_Bot"
      icon: "Telegram"
      enabled: false
cdn:
  defaultMode: "cdn"
  baseUrl: ""
`;
