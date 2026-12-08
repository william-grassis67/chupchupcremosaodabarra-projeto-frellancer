/* =========================================================
  CHECKOUT — carrinho, etapas de entrega e envio pelo WhatsApp.
  ========================================================= */

const Checkout = (function () {
  const form = document.getElementById("checkoutForm");
  const emptyNoticeEl = document.getElementById("checkoutEmptyNotice");
  const checkoutContentEl = document.getElementById("checkoutContent");
  const cartStepItemsEl = document.getElementById("cartStepItems");
  const cartStepSubtotalEl = document.getElementById("cartStepSubtotal");
  const minimumOrderMessageEl = document.getElementById("minimumOrderMessage");
  const progressListEl = document.querySelector(".checkout-progress-list");
  const reviewItemsEl = document.getElementById("reviewItems");
  const reviewCustomerNameEl = document.getElementById("reviewCustomerName");
  const reviewAddressEl = document.getElementById("reviewAddress");
  const reviewReferenceEl = document.getElementById("reviewReference");
  const summarySubtotalEl = document.getElementById("summarySubtotal");
  const summaryDeliveryEl = document.getElementById("summaryDelivery");
  const summaryTotalEl = document.getElementById("summaryTotal");
  const freeDeliveryMessageEl = document.getElementById("freeDeliveryMessage");
  const paymentOptionsEl = document.getElementById("paymentOptions");
  const submitBtn = document.getElementById("submitOrderBtn");
  const submitErrorEl = document.getElementById("submitError");
  const stepPanels = form ? [...form.querySelectorAll("[data-step-panel]")] : [];
  let currentQuote = null;
  let quoteError = "";
  let quoteRequestId = 0;
  let syncingQuote = false;
  let isSubmitting = false;
  let isBelowMinimum = false;
  let currentStep = 1;

  function formatPrice(value) {
    return Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = value;
    return div.innerHTML;
  }

  function updateMinimumOrderState(subtotal = Cart.getSubtotal()) {
    const missingCents = MIN_ORDER_VALUE_CENTS - Math.round(subtotal * 100);
    isBelowMinimum = missingCents > 0;
    minimumOrderMessageEl.hidden = !isBelowMinimum;
    minimumOrderMessageEl.textContent = isBelowMinimum
      ? `O pedido mínimo é R$ 24,00. Faltam ${formatPrice(missingCents / 100)} para continuar.`
      : "";
    document.getElementById("continueToCustomer").disabled = isBelowMinimum;
    submitBtn.disabled = isSubmitting || isBelowMinimum;
    return !isBelowMinimum;
  }

  function renderCartItems() {
    const items = Cart.getItems();
    cartStepItemsEl.innerHTML = items.map((item) => `
      <article class="checkout-cart-item">
        <div class="checkout-cart-product">
          <strong>${escapeHtml(item.name)}</strong>
          <span>${formatPrice(item.price)} por unidade</span>
        </div>
        <div class="checkout-cart-controls">
          <strong class="checkout-cart-line-total">${formatPrice(item.subtotal)}</strong>
          <div class="quantity-control" aria-label="Quantidade">
            <button type="button" data-action="decrement" data-product-id="${item.productId}" aria-label="Diminuir quantidade">−</button>
            <span>${item.quantity}</span>
            <button type="button" data-action="increment" data-product-id="${item.productId}" aria-label="Aumentar quantidade">+</button>
          </div>
          <button type="button" class="remove-cart-item" data-action="remove" data-product-id="${item.productId}">Remover</button>
        </div>
      </article>
    `).join("");
    cartStepSubtotalEl.textContent = formatPrice(Cart.getSubtotal());
    updateMinimumOrderState();
  }

  function renderReview() {
    const formData = new FormData(form);
    const items = currentQuote?.itens || Cart.getItems().map((item) => ({
      quantidade: item.quantity,
      nomeProduto: item.name,
      subtotal: item.subtotal,
    }));

    reviewItemsEl.innerHTML = items.map((item) => `
      <div class="summary-item">
        <span class="summary-item-name">${item.quantidade}x ${escapeHtml(item.nomeProduto)}</span>
        <span class="summary-item-qty">${formatPrice(Number(item.subtotal))}</span>
      </div>
    `).join("");

    reviewCustomerNameEl.textContent = formData.get("customerName")?.trim() || "Preencha seu nome";
    const street = formData.get("street")?.trim();
    const number = formData.get("number")?.trim();
    const complement = formData.get("complement")?.trim();
    const neighborhood = formData.get("neighborhood")?.trim();
    reviewAddressEl.textContent = [
      street && number ? `${street}, ${number}` : street || number,
      complement && `Complemento: ${complement}`,
      neighborhood,
    ].filter(Boolean).join("\n") || "Preencha seu endereço";
    reviewReferenceEl.textContent = formData.get("reference")?.trim()
      ? `Referência: ${formData.get("reference").trim()}`
      : "";

    const subtotal = currentQuote ? Number(currentQuote.valorProdutos) : Cart.getSubtotal();
    summarySubtotalEl.textContent = formatPrice(subtotal);
    const hasDeliveryQuote = currentQuote && currentQuote.taxaEntrega !== null;
    summaryDeliveryEl.textContent = hasDeliveryQuote
      ? (currentQuote.entregaGratis ? "GRÁTIS" : formatPrice(Number(currentQuote.taxaEntrega)))
      : quoteError || (neighborhood ? "Calculando entrega..." : "Selecione o bairro");
    summaryTotalEl.textContent = hasDeliveryQuote
      ? formatPrice(Number(currentQuote.valorTotal))
      : quoteError || (neighborhood ? "Calculando..." : "Selecione o bairro");
    freeDeliveryMessageEl.hidden = !currentQuote?.entregaGratis;
    updateMinimumOrderState(subtotal);
  }

  function showStep(step, focusHeading = true) {
    currentStep = step;
    stepPanels.forEach((panel) => {
      const isCurrent = Number(panel.dataset.stepPanel) === step;
      panel.hidden = !isCurrent;
      panel.classList.toggle("is-current", isCurrent);
    });

    const progress = progressListEl.querySelectorAll("[data-step-indicator]");
    progress.forEach((indicator) => {
      const indicatorStep = Number(indicator.dataset.stepIndicator);
      indicator.classList.toggle("is-current", indicatorStep === step);
      indicator.classList.toggle("is-complete", indicatorStep < step);
      if (indicatorStep === step) indicator.setAttribute("aria-current", "step");
      else indicator.removeAttribute("aria-current");
    });
    progressListEl.style.setProperty("--step-progress", `${((step - 1) / 3) * 75}%`);

    if (step === 4) renderReview();
    if (focusHeading) {
      stepPanels[step - 1].querySelector("h2").focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function refreshQuote() {
    if (syncingQuote) return null;
    if (Cart.isEmpty()) {
      quoteRequestId += 1;
      currentQuote = null;
      quoteError = "";
      renderReview();
      return null;
    }

    const neighborhood = form.elements.neighborhood.value;
    if (!neighborhood) {
      quoteRequestId += 1;
      currentQuote = null;
      quoteError = "";
      renderReview();
      return null;
    }

    const requestId = ++quoteRequestId;
    quoteError = "";
    try {
      const quote = await api.quoteOrder({
        bairro: neighborhood,
        itens: Cart.getItems().map((item) => ({
          produtoId: Number(item.productId),
          quantidade: Number(item.quantity),
        })),
      });
      if (requestId !== quoteRequestId) return null;

      currentQuote = quote;
      syncingQuote = true;
      Cart.syncProducts(quote.itens.map((item) => ({
        id: item.produtoId,
        name: item.nomeProduto,
        price: Number(item.precoUnitario),
      })));
      syncingQuote = false;
      renderCartItems();
      renderReview();
      return quote;
    } catch (error) {
      if (requestId !== quoteRequestId) return null;
      currentQuote = null;
      quoteError = "Não foi possível calcular";
      renderReview();
      return null;
    } finally {
      syncingQuote = false;
    }
  }

  function renderPaymentOptions() {
    paymentOptionsEl.innerHTML = PAYMENT_METHODS.map(
      (method, index) => `
      <label class="radio-card">
        <input type="radio" name="paymentMethod" value="${method.value}" ${index === 0 ? "checked" : ""} required />
        <span>
          <span class="radio-label">${escapeHtml(method.label)}</span><br />
          <span class="radio-desc">${escapeHtml(method.desc)}</span>
        </span>
      </label>`
    ).join("");
  }

  function clearFieldErrors() {
    form.querySelectorAll(".field.has-error, [data-field].has-error").forEach((field) => {
      field.classList.remove("has-error");
    });
    form.querySelectorAll(".error-msg").forEach((errorEl) => {
      errorEl.textContent = "";
    });
    submitErrorEl.classList.remove("is-visible");
    submitErrorEl.textContent = "";
  }

  function setFieldError(name, message) {
    const field = form.querySelector(`[data-field="${name}"]`);
    if (!field) return;
    field.classList.add("has-error");
    const errorEl = field.querySelector(".error-msg");
    if (errorEl) errorEl.textContent = message;
  }

  function validateStep(step, formData) {
    const requiredByStep = {
      2: { customerName: "Informe seu nome completo." },
      3: {
        street: "Informe o endereço.",
        number: "Informe o número da residência.",
        neighborhood: "Selecione um bairro válido para entrega.",
      },
    };

    let valid = true;
    Object.entries(requiredByStep[step] || {}).forEach(([name, message]) => {
      if (!formData.get(name)?.toString().trim()) {
        setFieldError(name, message);
        valid = false;
      }
    });

    if (step === 4 && !formData.get("paymentMethod")) {
      setFieldError("paymentMethod", "Selecione uma forma de pagamento.");
      valid = false;
    }
    return valid;
  }

  function getApiErrorMessage(error) {
    if (!error.errors || Array.isArray(error.errors)) return error.message;
    const details = Object.entries(error.errors)
      .map(([field, message]) => `${field}: ${message}`)
      .join(" ");
    return details ? `${error.message} ${details}` : error.message;
  }

  function buildWhatsAppMessage(formData, order) {
    const payment = PAYMENT_METHODS.find((method) => method.value === formData.get("paymentMethod"));
    const items = order.itens
      .map((item) => `- ${item.quantidade}x ${item.nomeProduto} — ${formatPrice(Number(item.subtotal))}`)
      .join("\n");
    const deliveryFee = order.entregaGratis ? "GRÁTIS" : formatPrice(Number(order.taxaEntrega));
    const complement = formData.get("complement").trim();
    const address = [
      `${formData.get("street").trim()}, ${formData.get("number").trim()}`,
      complement && `Complemento: ${complement}`,
      `Bairro: ${formData.get("neighborhood").trim()}`,
    ].filter(Boolean).join("\n");
    const reference = formData.get("reference").trim() || "Não informado";
    const notes = formData.get("notes").trim() || "Nenhuma";

    return `*CHUP CHUP CREMOSÃO DA BARRA*\n\n*NOVO PEDIDO*\n\nCliente: ${formData.get("customerName").trim()}\nPagamento: ${payment ? payment.label : formData.get("paymentMethod")}\n\n*Produtos:*\n${items}\n\n*RESUMO DO PEDIDO*\nSubtotal: ${formatPrice(Number(order.valorProdutos))}\nTaxa de entrega: ${deliveryFee}\n*Total: ${formatPrice(Number(order.valorTotal))}*\n\n*ENDEREÇO DE ENTREGA:*\n${address}\nPonto de referência: ${reference}\n\n*OBSERVAÇÕES:*\n${notes}`;
  }

  function setLoading(isLoading) {
    isSubmitting = isLoading;
    submitBtn.disabled = isSubmitting || isBelowMinimum;
    submitBtn.textContent = isLoading
      ? "Abrindo WhatsApp..."
      : "Finalizar pedido pelo WhatsApp";
  }

  async function syncCartWithCatalog() {
    const firstPage = await api.getProductsPage({ page: 1, limit: 100 });
    const products = [...(firstPage.data || [])];
    for (let page = 2; page <= (firstPage.meta.totalPages || 1); page += 1) {
      const nextPage = await api.getProductsPage({ page, limit: 100 });
      products.push(...(nextPage.data || []));
    }
    if (!currentQuote) {
      Cart.syncProducts(products.map((product) => ({
        id: product.id,
        name: product.nome,
        price: Number(product.preco),
        image: product.imagem,
      })));
    }
  }

  function renderEmptyState() {
    const isEmpty = Cart.isEmpty();
    emptyNoticeEl.hidden = !isEmpty;
    checkoutContentEl.hidden = isEmpty;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting || currentStep !== 4) return;
    clearFieldErrors();

    if (Cart.isEmpty()) {
      renderEmptyState();
      return;
    }
    if (!updateMinimumOrderState()) {
      showStep(1);
      return;
    }

    const formData = new FormData(form);
    for (const step of [2, 3, 4]) {
      if (!validateStep(step, formData)) {
        showStep(step);
        return;
      }
    }

    setLoading(true);
    try {
      const quote = await refreshQuote();
      if (!quote) throw new Error("Não foi possível atualizar os preços. Tente novamente.");
      if (Math.round(Number(quote.valorProdutos) * 100) < MIN_ORDER_VALUE_CENTS) {
        updateMinimumOrderState(Number(quote.valorProdutos));
        showStep(1);
        return;
      }

      const reference = formData.get("reference").trim();
      const notes = formData.get("notes").trim();
      const observations = [
        reference && `Ponto de referência: ${reference}`,
        notes && `Observações: ${notes}`,
      ].filter(Boolean).join("\n") || null;

      const order = await api.createOrder({
        nomeCliente: formData.get("customerName").trim(),
        endereco: formData.get("street").trim(),
        numero: formData.get("number").trim(),
        complemento: formData.get("complement").trim() || null,
        bairro: formData.get("neighborhood"),
        observacao: observations,
        formaPagamento: formData.get("paymentMethod"),
        itens: Cart.getItems().map((item) => ({
          produtoId: Number(item.productId),
          quantidade: Number(item.quantity),
        })),
      });

      const message = buildWhatsAppMessage(formData, order);
      sessionStorage.setItem("chupchup:lastOrder", JSON.stringify({ order, message }));
      window.location.href = "../pages/success.html";
    } catch (error) {
      submitErrorEl.textContent = getApiErrorMessage(error) || "Não foi possível registrar o pedido.";
      submitErrorEl.classList.add("is-visible");
    } finally {
      setLoading(false);
    }
  }

  function init() {
    if (!form) return;

    renderEmptyState();
    if (Cart.isEmpty()) return;

    renderPaymentOptions();
    renderCartItems();
    renderReview();
    showStep(1, false);

    cartStepItemsEl.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const productId = Number(button.dataset.productId);
      if (button.dataset.action === "increment") Cart.increment(productId);
      if (button.dataset.action === "decrement") Cart.decrement(productId);
      if (button.dataset.action === "remove") Cart.removeItem(productId);
    });

    document.getElementById("continueToCustomer").addEventListener("click", () => {
      clearFieldErrors();
      if (Cart.isEmpty()) {
        renderEmptyState();
        return;
      }
      if (updateMinimumOrderState()) showStep(2);
    });
    document.getElementById("backToCart").addEventListener("click", () => showStep(1));
    document.getElementById("continueToAddress").addEventListener("click", () => {
      clearFieldErrors();
      if (validateStep(2, new FormData(form))) showStep(3);
    });
    document.getElementById("backToCustomer").addEventListener("click", () => showStep(2));
    document.getElementById("continueToReview").addEventListener("click", () => {
      clearFieldErrors();
      if (!validateStep(3, new FormData(form))) return;
      showStep(4);
      if (form.elements.neighborhood.value) refreshQuote();
    });
    document.getElementById("backToAddress").addEventListener("click", () => showStep(3));
    form.addEventListener("submit", handleSubmit);
    form.elements.neighborhood.addEventListener("change", refreshQuote);

    Cart.onChange(() => {
      renderEmptyState();
      renderCartItems();
      if (Cart.isEmpty()) {
        quoteRequestId += 1;
        currentQuote = null;
        quoteError = "";
        renderReview();
        return;
      }
      if (!syncingQuote) {
        currentQuote = null;
        quoteError = "";
        if (form.elements.neighborhood.value) refreshQuote();
      }
      renderReview();
    });

    syncCartWithCatalog().catch(() => {
      submitErrorEl.textContent = "Não foi possível atualizar os preços do cardápio.";
      submitErrorEl.classList.add("is-visible");
    });
  }

  return { init };
})();
