import { mount, ChatWidget, type MountOptions } from '../index'

const options: MountOptions = {
    flowId: '11111111-1111-4111-8111-111111111111',
    apiHost: 'https://cuttlely.example',
    mode: 'page',
    unlockToken: 'grant-token',
    onLocked: (info) => {
        const required: true = info.passwordRequired
        const title: string | undefined = info.title
        void required
        void title
    }
}

declare const el: HTMLElement
const controller = mount(el, options)
const widget = new ChatWidget(el, options)
controller.destroy()
widget.destroy()
