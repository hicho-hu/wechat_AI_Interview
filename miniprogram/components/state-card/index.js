Component({
  properties: {
    title: String,
    description: String,
    action: String,
    loading: Boolean,
  },
  methods: {
    act() {
      this.triggerEvent("action");
    },
  },
});
