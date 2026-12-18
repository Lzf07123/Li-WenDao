import { createApp } from 'vue'
import './style.css'

// 后台不创建访客身份，也不连接游戏房间。
const page = /^\/admin\/?$/.test(location.pathname) ? import('./Admin.vue') : import('./App.vue')
page.then(({ default: App }) => createApp(App).mount('#app'))
