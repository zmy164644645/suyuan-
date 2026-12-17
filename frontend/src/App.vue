<template>
    <el-container class="zhuangkuangjia">
        <el-aside width="236px" class="zuocequ">
            <Cebianlan />
        </el-aside>
        <el-main class="zhuneirong">
            <router-view v-slot="{ Component }">
                <transition name="sy-yemianqiehuan" mode="out-in">
                    <component :is="Component" />
                </transition>
            </router-view>
        </el-main>
    </el-container>
</template>

<script setup>
import Cebianlan from './components/Cebianlan.vue';
</script>

<style scoped>
.zhuangkuangjia {
    height: 100vh;
    background: transparent;
}

.zuocequ {
    overflow: hidden;
    border-right: 1px solid rgba(255, 255, 255, 0.08);
    background: var(--sy-cebianlan-boli);
    backdrop-filter: saturate(180%) blur(20px);
}

.zhuneirong {
    padding: 24px 28px;
    background: transparent;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
}
</style>